import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeTheme, protocol, session, shell } from 'electron';
import { extname, join, resolve, sep } from 'node:path';
import { access, readFile } from 'node:fs/promises';
import { QueueService } from './queue/service';
import { registerQueueIpc } from './queue/ipc';
import { detectTools } from './tools';
import { AppError, authSchema, friendlyError, inspectSchema, startSchema, videoUrlSchema } from './validation';
import { parseSource } from './sources/urls';
import { Thumbnails } from './files/thumbnails';
import { createRedirectProbe } from './sources/redirects';
import { systemProxyFactory, testProxy } from './network/system-proxy';
import { createNetworkRunner } from './network/runner';
import { prepareAccessFixture } from './access/fixture';
import { AccessManager } from './access/manager';
import { z } from 'zod';
import { createAppRunner } from './process';
import { executableName } from './process/platform';
import { mockRedirectProbe, mockRunner } from './mock';
import { BackgroundRuntime } from './background';
import { ToolSetup } from './maintenance/tools';
import { registerMaintenanceIpc } from './maintenance/ipc';
import { cleanRecovery } from './files/recovery';
import { QuickShortcut, readClipboardLinks } from './quick-shortcut';
const testRoot = !app.isPackaged && process.env.CLIPKEEP_TEST_MODE === '1' ? process.env.CLIPKEEP_TEST_ROOT : undefined;
if (testRoot) app.setPath('userData', join(testRoot, 'user-data'));
app.setName('拾片');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
let window: BrowserWindow | undefined;
let service: QueueService;
let accessManager: AccessManager;
let toolSetup: ToolSetup;
let quickShortcut: QuickShortcut;
let quitting = false;
let savingExit = false;
const background = new BackgroundRuntime(!!testRoot);
let recoveryTimer: ReturnType<typeof setInterval> | undefined;
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (window?.isMinimized()) window.restore(); window?.show(); window?.focus(); });
app.on('activate', () => { window?.show(); window?.focus(); });
function createShortcut() {
  const events: NodeJS.EventEmitter = app;
  let testHandler: (() => void) | undefined;
  const registry = testRoot ? {
    register: (_key: string, callback: () => void) => {
      testHandler = callback;
      events.on('clip:test-quick-paste', callback);
      return true;
    },
    unregister: () => {
      if (testHandler) events.off('clip:test-quick-paste', testHandler);
      testHandler = undefined;
    },
  } : globalShortcut;
  return new QuickShortcut(app.getPath('userData'), registry, () => {
    if (!window || window.isDestroyed() || quitting || savingExit) return;
    if (window.isMinimized()) window.restore();
    if (!window.isVisible()) window.showInactive();
    window.webContents.send('clip:quick-paste');
  });
}
async function saveAndQuit() {
  if (savingExit) return;
  savingExit = true;
  try { await service.shutdown(); await accessManager.dispose(); background.dispose(window); clearInterval(recoveryTimer); quitting = true; app.quit(); }
  catch { await dialog.showMessageBox(window!, { message: '任务保存需要检查，请检查磁盘空间与目录权限后再退出。' }); }
  finally { savingExit = false; }
}

function registerIpc(createProxy: ReturnType<typeof systemProxyFactory>) {
  const handle = (name: string, action: (input: unknown) => unknown) => ipcMain.handle(`clip:${name}`, async (event, input: unknown, ...extra: unknown[]) => {
    try {
      if (event.sender !== window?.webContents || event.senderFrame !== window.webContents.mainFrame
        || event.senderFrame.url !== 'app://clipkeep/index.html') throw new AppError('IPC', '请求来源无效。');
      if (extra.length) throw new AppError('IPC', '请求参数无效。');
      if (!action.length) z.undefined().parse(input);
      if (toolSetup.busy && !['snapshot', 'maintenance'].includes(name)) throw new AppError('BUSY', '解析工具维护正在进行');
      return { ok: true, value: await action(input) };
    } catch (error) { return { ok: false, error: friendlyError(error) }; }
  });
  handle('test-proxy', () => testProxy(createProxy));
  handle('snapshot', () => service.snapshot());
  handle('clipboard-read', () => readClipboardLinks(() => clipboard.readText(), testRoot));
  handle('shortcut-get', () => quickShortcut.get());
  handle('shortcut-set', input => quickShortcut.set(z.boolean().parse(input)));
  handle('quick-group', input => {
    const group = z.object({
      action: z.enum(['begin', 'end']), requestIds: z.array(z.string().uuid()).min(2).max(50),
      duplicateCount: z.number().int().min(0).max(50).optional(), pendingCount: z.number().int().min(0).max(50).optional(),
    }).strict().parse(input);
    return background.quickGroup(group, service.snapshot(), window);
  });
  registerQueueIpc(handle, service, testRoot);
  registerMaintenanceIpc(handle, { service, tools: toolSetup, createProxy, window: () => window!, testRoot });
  handle('tools', () => service.checkTools());
  handle('playlist', input => {
    const { url, useBrowser } = videoUrlSchema.extend({ useBrowser: z.boolean() }).parse(input);
    return service.inspectPlaylist(url, useBrowser, testRoot ? undefined : createProxy);
  });
  handle('inspect', input => { const parsed = inspectSchema.parse(input); return service.inspect(parsed.url, parsed.useBrowser, parsed.videoIndex, parsed); });
  handle('start', input => service.start(startSchema.parse(input)));
  handle('retry', input => service.retry(authSchema.parse(input)));
  handle('login', input => accessManager.login(z.enum(['douyin', 'vimeo', 'twitter', 'wechat']).parse(input)));
  handle('access', input => accessManager.open(videoUrlSchema.parse(input).url));
  handle('access-clear', async input => {
    const { platform } = z.object({ platform: z.enum(['douyin', 'vimeo', 'twitter', 'wechat']) }).strict().parse(input);
    await service.revoke(platform, () => accessManager.clear(platform));
  });
  handle('cancel', () => service.cancel());
  handle('video', async input => {
    const url = parseSource(videoUrlSchema.parse(input).url).url;
    if (!testRoot) await shell.openExternal(url);
  });
  handle('retry-directory', async input => {
    const id = z.string().uuid().parse(input);
    const selected = testRoot ? testRoot : (await dialog.showOpenDialog(window!, {
      title: '为此任务选择新的保存位置', defaultPath: service.snapshot().saveDirectory,
      properties: ['openDirectory', 'createDirectory'],
    })).filePaths[0];
    if (!selected) return false;
    await service.action({ action: 'retryNow', id, directory: selected });
    return true;
  });
  handle('directory', async () => {
    if (testRoot) return service.setDirectory(testRoot);
    const result = await dialog.showOpenDialog(window!, { title: '选择保存目录',
      defaultPath: service.snapshot().saveDirectory, properties: ['openDirectory', 'createDirectory'] });
    return result.canceled ? service.snapshot().saveDirectory : service.setDirectory(result.filePaths[0]);
  });
  handle('folder', async () => {
    const state = service.snapshot();
    const path = state.job?.directory || state.saveDirectory;
    const error = await shell.openPath(path);
    if (error) throw new AppError('FOLDER', '无法打开文件夹，请确认目录仍然存在。');
  });
}
function configureSecurity(thumbnails: Thumbnails) {
  const root = resolve(app.getAppPath(), 'dist');
  protocol.handle('app', async request => {
    const url = new URL(request.url);
    if (url.host !== 'clipkeep' || url.username || url.password || request.method !== 'GET') return new Response(null, { status: 403 });
    if (url.pathname.startsWith('/thumbs/')) {
      const image = await thumbnails.read(url.pathname.slice(8));
      return image ? new Response(new Uint8Array(image.bytes), { headers: { 'Content-Type': image.mime,
        'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } }) : new Response(null, { status: 404 });
    }
    let path: string;
    try { path = resolve(root, `.${decodeURIComponent(url.pathname)}`); }
    catch { return new Response(null, { status: 400 }); }
    if (url.host !== 'clipkeep' || !path.startsWith(root + sep)) return new Response('Forbidden', { status: 403 });
    const mime: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
    if (!mime[extname(path)]) return new Response('Not found', { status: 404 });
    try { return new Response(new Uint8Array(await readFile(path)), { headers: { 'Content-Type': mime[extname(path)] } }); }
    catch { return new Response('Not found', { status: 404 }); }
  });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !details.url.startsWith('app://clipkeep/') });
  });
}
const windows = process.platform === 'win32';
function overlay() {
  return nativeTheme.shouldUseDarkColors
    ? { color: '#14171a', symbolColor: '#f3f4f6', height: 36 }
    : { color: '#f8f9fa', symbolColor: '#111827', height: 36 };
}
function syncTheme(state: ReturnType<QueueService['snapshot']>) {
  const theme = state.preferences?.theme ?? 'system';
  if (nativeTheme.themeSource !== theme) nativeTheme.themeSource = theme;
}
function createWindow() {
  syncTheme(service.snapshot());
  if (windows) nativeTheme.on('updated', () => {
    if (window && !window.isDestroyed()) window.setTitleBarOverlay(overlay());
  });
  window = new BrowserWindow({ width: 1000, height: 700, minWidth: 820, minHeight: 640,
    title: '拾片', backgroundColor: overlay().color, titleBarStyle: windows ? 'hidden' : 'hiddenInset',
    titleBarOverlay: windows ? overlay() : false, autoHideMenuBar: windows, show: false,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), nodeIntegration: false,
      contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false, spellcheck: false } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  window.once('ready-to-show', () => window?.show());
  let confirming = false;
  window.on('close', event => {
    if (quitting) return;
    event.preventDefault();
    if (confirming) return;
    confirming = true;
    const confirm = service.busy ? dialog.showMessageBox(window!, { type: 'question', message: '关闭窗口后继续下载',
      detail: windows ? '最小化到任务栏继续下载，或保存任务并退出。' : '后台运行时可从 Dock 返回。退出会保存任务，重新打开后继续队列。', buttons: [windows ? '最小化到任务栏' : '后台继续下载', '保留窗口', '保存任务并退出'], cancelId: 1, defaultId: service.snapshot().preferences?.background === false ? 2 : 0 })
      : Promise.resolve({ response: windows || service.snapshot().preferences?.background === false ? 2 : 0 });
    void confirm.then(async result => {
      if (result.response === 0) { if (windows) window?.minimize(); else window?.hide(); }
      if (result.response === 2) await saveAndQuit();
    }).catch(() => dialog.showMessageBox(window!, { message: '任务保存需要检查，请检查磁盘空间与目录权限后再退出。' }))
      .finally(() => { confirming = false; });
  });
  void window.loadURL('app://clipkeep/index.html');
}
void app.whenReady().then(async () => {
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(join(app.getAppPath(), 'assets/brand/clipkeep-icon-v2.png'));
  const createProxy = systemProxyFactory(session.defaultSession, () => service?.snapshot().preferences);
  const thumbnails = new Thumbnails(app.getPath('userData'), createProxy);
  const redirectProbe = testRoot ? mockRedirectProbe : createRedirectProbe(createProxy);
  configureSecurity(thumbnails);
  const bundledDirectory = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'vendor');
  const ytdlp = join(bundledDirectory, executableName('yt-dlp'));
  const runner = testRoot ? mockRunner(testRoot) : createNetworkRunner(await createAppRunner(app.getPath('userData')), createProxy);
  toolSetup = new ToolSetup(app.getPath('userData'), runner, async () =>
    (await service.model.toolsCache.get()).find(tool => tool.name === 'yt-dlp' && tool.ready)?.path, { createProxy });
  await toolSetup.load();
  accessManager = new AccessManager({ runner, createProxy: testRoot ? undefined : createProxy, redirectProbe, owner: () => window, changed: () => service?.refreshAccess(),
    proxyPreferenceKey: () => {
      const preferences = service?.model.state.preferences;
      return JSON.stringify([preferences?.proxyMode ?? 'system', preferences?.proxyMode === 'custom' ? preferences.proxyUrl : undefined]);
    },
    prepareSession: testRoot ? async (value, captured) => {
      if (await access(join(testRoot, 'access-fixture')).then(() => true, () => false)) await prepareAccessFixture(value, testRoot, captured);
    } : undefined });
  service = new QueueService({ dataDirectory: app.getPath('userData'), saveDirectory: testRoot ?? app.getPath('downloads'), mock: !!testRoot, runner, thumbnails: testRoot ? undefined : thumbnails,
    resolveAccess: (source, id, signal) => accessManager.resolve(source, id, signal), accessSnapshot: () => accessManager.snapshot(),
    redirectProbe,
    detect: async () => {
      const managed = await toolSetup.managed();
      const tools = await detectTools(managed ?? ytdlp, runner, undefined, toolSetup.paths, { bundledDirectory, packaged: app.isPackaged });
      if (testRoot && await access(join(testRoot, 'missing-tool')).then(() => true, () => false))
        return tools.map(tool => tool.name === 'ffmpeg' ? { ...tool, ready: false } : tool);
      return tools;
    },
    changed: state => { if (window && !window.isDestroyed()) { syncTheme(state); background.update(state, window); window.webContents.send('clip:change', state); } },
  });
  await service.initialize();
  quickShortcut = createShortcut();
  await quickShortcut.load();
  registerIpc(createProxy); createWindow();
  recoveryTimer = setInterval(() => {
    void service.model.serial(() => cleanRecovery(service.model.state.tasks.filter(task => !service.model.active.has(task.id)), service.model.state.preferences.retentionDays ?? 7, true))
      .catch(() => { service.model.message = '过期恢复文件清理需要检查'; service.model.emit(); });
  }, 3_600_000);
  recoveryTimer.unref();
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: '拾片', submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'quit' }] },
    { label: '编辑', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
  ]));
  await service.checkTools();
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('will-quit', () => quickShortcut?.dispose());
app.on('before-quit', event => {
  if (!quitting && service) { event.preventDefault(); void saveAndQuit(); }
});
