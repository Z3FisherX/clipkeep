import { Duplex, type Stream } from 'node:stream';
// Dual pipes keep session data and media metadata inside the process boundary.
import { execFile, spawn } from 'node:child_process';
import { AppError } from './validation';
import { classifyFailure } from './failures';
import { ProcessOutput } from './process/output';
import { prepareEphemeralInputs, withEphemeralInputs } from './process/ephemeral';
import { processEnvironment, windowsTaskkill } from './process/platform';
import type { PlatformId } from '../shared/platforms';
export { classifyFailure } from './failures';
export interface RunOptions {
  signal?: AbortSignal; timeout?: number; maxOutput?: number; onLine?: (line: string) => void; failOnStderr?: boolean;
  platform?: PlatformId;
  captureOutput?: boolean;
  network?: 'public'; stdin?: string; pipeInput?: string; mediaInput?: string;
}
export type Runner = (executable: string, args: string[], options?: RunOptions) => Promise<string>;
function attachInput(stream: Stream | null | undefined, input: string | undefined) {
  if (!(stream instanceof Duplex)) return;
  stream.on('data', () => {}); stream.on('error', () => {}); stream.end(input);
}
export const COOKIE_PIPE_PATH = '/dev/fd/3';
const MEDIA_PIPE_PATH = '/dev/fd/4';
export function inputArguments(args: string[], mediaPath?: string, cookiePath?: string): string[] {
  const result = [...args];
  if (cookiePath !== undefined) {
    const index = result.indexOf('--cookies');
    if (index < 0 || result[index + 1] !== COOKIE_PIPE_PATH) throw new AppError('INPUT', '网页会话参数需要重新准备。');
    result[index + 1] = cookiePath;
  }
  if (mediaPath === undefined) return result;
  if (result.at(-2) !== '--') throw new AppError('INPUT', '播放来源参数需要重新读取。');
  return [...result.slice(0, -2), '--load-info-json', mediaPath];
}
function taskkill(pid: number, force: boolean): Promise<boolean> {
  const command = windowsTaskkill(pid, force);
  return new Promise(resolve => {
    execFile(command.executable, command.args, { shell: false, windowsHide: true,
      env: processEnvironment(), timeout: force ? 4000 : 1800 }, error => resolve(!error));
  });
}
async function terminateWindowsTree(pid: number, forceChild: () => void) {
  if (await taskkill(pid, false)) return;
  if (!await taskkill(pid, true)) forceChild();
}

function createRunner(dataDirectory?: string): Runner {
  return async (executable, args, options = {}) => {
    if (options.signal?.aborted) throw cancelled();
    if ([options.stdin, options.pipeInput, options.mediaInput].some(value => value && Buffer.byteLength(value) > 1_048_576))
      throw new AppError('INPUT', '进程输入需要重新读取。');

    const privateInput = options.pipeInput !== undefined || options.mediaInput !== undefined;
    if (process.platform === 'win32' && privateInput) {
      if (!dataDirectory) throw new AppError('SESSION_STORAGE', '请从拾片窗口重新准备网页会话。');
      return withEphemeralInputs(dataDirectory, { cookie: options.pipeInput, media: options.mediaInput },
        files => runChild(executable, inputArguments(args, files.media, files.cookie), { ...options, pipeInput: undefined, mediaInput: undefined }));
    }
    return runChild(executable, inputArguments(args, options.mediaInput === undefined ? undefined : MEDIA_PIPE_PATH), options);
  };
}
export const run: Runner = createRunner();
export async function createAppRunner(dataDirectory: string): Promise<Runner> {
  if (process.platform !== 'win32') return run;
  await prepareEphemeralInputs(dataDirectory);
  return createRunner(dataDirectory);
}

function cancelled() { return new AppError('CANCELLED', '已取消，临时文件已保留。'); }

function runChild(executable: string, args: string[], options: RunOptions): Promise<string> {
  if (options.signal?.aborted) return Promise.reject(cancelled());
  const windows = process.platform === 'win32';
  return new Promise<string>((resolve, reject) => {
    const flags = { shell: false, windowsHide: true, detached: !windows, env: processEnvironment() };
    const standardIO: ('ignore' | 'pipe')[] = [options.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'];
    const child = spawn(executable, args, { ...flags, stdio: windows ? standardIO : [
      ...standardIO, options.pipeInput === undefined ? 'ignore' : 'pipe', options.mediaInput === undefined ? 'ignore' : 'pipe',
    ] });
    attachInput(child.stdio[3], options.pipeInput); attachInput(child.stdio[4], options.mediaInput);
    if (child.stdin) { child.stdin.on('error', () => {}); child.stdin.end(options.stdin); }
    const stdout = new ProcessOutput(options.maxOutput ?? 8_000_000, options.onLine, options.captureOutput ?? true);
    let stderr = '';
    let stopped: AppError | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let stoppingTree: Promise<void> | undefined;
    const killGroup = (signal: NodeJS.Signals) => {
      if (!child.pid) return;
      try { process.kill(-child.pid, signal); } catch { /* Already exited. */ }
    };
    const stop = (error: AppError) => {
      if (stopped) return;
      stopped = error;
      if (windows) {
        if (child.pid) stoppingTree = terminateWindowsTree(child.pid, () => {
          if (child.exitCode === null && child.signalCode === null) child.kill();
        });
      } else {
        killGroup('SIGTERM');
        killTimer = setTimeout(() => killGroup('SIGKILL'), 1800);
      }
    };
    const cancel = () => stop(cancelled());
    const timeout = setTimeout(() => stop(new AppError('TIMEOUT', '操作超时。请检查网络后重试。')), options.timeout ?? 43_200_000);
    const cleanup = () => { clearTimeout(timeout); clearTimeout(killTimer); options.signal?.removeEventListener('abort', cancel); };
    options.signal?.addEventListener('abort', cancel, { once: true });
    if (options.signal?.aborted) cancel();
    child.stdout!.on('data', (chunk: Buffer) => {
      if (stopped) return;
      try { stdout.write(chunk); }
      catch (error) { stop(error instanceof AppError ? error : new AppError('TOOL_FAILED', '工具输出处理需要重试。')); }
    });
    child.stderr!.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-32_000); });
    child.on('error', () => { cleanup(); reject(new AppError('TOOL_MISSING', '工具无法启动，请重新检测依赖和执行权限。')); });
    const finish = (code: number | null) => {
      if (stopped) reject(stopped);
      else if (code !== 0 || (options.failOnStderr && stderr.trim())) reject(classifyFailure(stderr, args.includes('--cookies-from-browser'), options.platform));
      else {
        try { resolve(stdout.finish()); } catch { reject(new AppError('TOOL_FAILED', '工具输出处理需要重试。')); }
      }
    };
    child.on('close', code => {
      cleanup();
      if (stoppingTree) void stoppingTree.then(() => finish(code), reject);
      else finish(code);
    });
  });
}
