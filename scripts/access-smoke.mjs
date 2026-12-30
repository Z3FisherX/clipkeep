import { testTool } from './test-tools.ts';
import { startDownload } from './ui-download.mjs';
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, unlink } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { URL } from 'node:url';
const destination = resolve('evidence/access-ui');
await mkdir(destination, { recursive: true });
const root = await mkdtemp(join(destination, 'runtime-'));
const ffmpeg = testTool('ffmpeg');
execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-n', '-f', 'lavfi', '-i',
  'testsrc2=size=360x640:rate=24:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(root, 'fixture.mp4')]);
execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-n', '-i', join(root,'fixture.mp4'), '-vn','-c:a','copy',join(root,'fixture.m4a')]);
await writeFile(join(root,'access-fixture'),'fixture');
const env = {...process.env,CLIPKEEP_TEST_MODE:'1',CLIPKEEP_TEST_ROOT:root}; delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({args:['.'],env});
const watchdog = setTimeout(()=>app.process().kill('SIGKILL'),180_000);
const checks = [], errors = [];
let page;
const snapshot = async () => { const value = await page.evaluate(()=>window.desktop.snapshot()); assert.equal(value.ok,true); return value.value; };
const composer = () => page.locator('.composer');
const source = () => composer().getByLabel('视频链接', { exact: true });
async function openSourceAccess() {
  const details = composer().locator('.source-access');
  if (!await details.evaluate(element => element.open)) await details.locator(':scope > summary').click();
  return details;
}
async function openLogin(url) {
  if (await source().inputValue() !== url) await source().fill(url);
  await (await openSourceAccess()).getByRole('button', { name: '打开网页登录', exact: true }).click();
}
async function toolbar() {
  for (let index = 0; index < 200; index++) {
    const value = app.windows().find(window => window.url() === 'app://clipkeep/access.html');
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Access toolbar did not open');
}
async function readCaptured() {
  const access = await openSourceAccess();
  await access.getByRole('button', { name: '使用网页会话读取', exact: true }).click();
  await access.getByRole('button', { name: /MP4 来源 1/ }).click();
  await composer().locator('.video-preview').getByRole('heading', { name: '网页登录测试影片', exact: true }).waitFor();
}
async function chooseMode(mode, label) {
  const button = composer().getByRole('button', { name: label, exact: true });
  await button.click();
  for (let attempt = 0; attempt < 100; attempt++) {
    if ((await snapshot()).preferences.mode === mode && await button.isEnabled()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Output mode did not settle: ${mode}`);
}
async function waitJob(status) {
  for(let index=0;index<200;index++) { const job=(await snapshot()).job;
    if(job?.status===status)return job;
    if(['failed', 'awaitingInput'].includes(job?.status) && status==='done')assert.fail(JSON.stringify(job.error));
    await new Promise(resolve=>setTimeout(resolve,100)); }
  assert.fail(`Expected ${status}`);
}
async function inspectSession(url, id) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const reply = await page.evaluate(input => window.desktop.inspect(input), { url, useBrowser: false, useSession: true, candidateId: id });
    if (reply.ok || reply.error.code !== 'BUSY') return reply;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Session read remained busy');
}
try {
  page=await app.firstWindow(); page.on('pageerror',error=>errors.push(error.message));
  await page.waitForFunction(async ()=>(await window.desktop.snapshot()).value.tools.length===4);
  const scenarios=[{platform:'douyin',url:'分享 https://v.douyin.com/example/'},
    {platform:'vimeo',url:'https://vimeo.com/76979871'}, {platform:'twitter',url:'https://x.com/i/web/status/2113610514878124413'}];
  for(const item of scenarios) {
    await source().fill(item.url);
    const pending=await inspectSession(item.url); assert.equal(pending.error.code,'SESSION_REQUIRED');
    await openLogin(item.url);
    const local = await toolbar();
    await local.getByRole('button',{name:'使用此会话',exact:true}).waitFor();
    await page.waitForFunction(platform=>(window.desktop.snapshot().then(value=>value.value.access?.find(item=>item.platform===platform)?.candidates.length>0)),item.platform);
    assert.equal((await inspectSession(item.url)).error.code,'SESSION_REQUIRED');
    const remote=app.windows().find(value=>value.url().startsWith('https://')); assert.ok(remote);
    assert.deepEqual(await remote.evaluate(()=>({desktop:typeof window.desktop,access:typeof window.accessWindow,require:typeof window.require,process:typeof window.process})),
      {desktop:'undefined',access:'undefined',require:'undefined',process:'undefined'});
    const preferences=await app.evaluate(({webContents})=>webContents.getAllWebContents().filter(value=>value.getURL().startsWith('https://')).map(value=>({
      sandbox:value.getLastWebPreferences().sandbox,node:value.getLastWebPreferences().nodeIntegration,isolation:value.getLastWebPreferences().contextIsolation,persist:value.session.isPersistent()})));
    assert.ok(preferences.every(value=>value.sandbox && !value.node && value.isolation && !value.persist));
    await local.getByRole('button',{name:'使用此会话',exact:true}).click();
    await readCaptured();
    const serialized=JSON.stringify(await snapshot()); assert.equal(serialized.includes('fixture-private'),false);
    await page.screenshot({path:`${destination}/ui-${item.platform}-session.png`,fullPage:true,animations:'disabled'});
    const modes=item.platform==='douyin'?[['both','双份'],['audio','纯音频'],['video','视频']]:[['both','双份']];
    for(const [mode,label] of modes){
      if (!await composer().locator('.video-preview').isVisible()) { await openLogin(item.url); await readCaptured(); }
      await chooseMode(mode, label);
      await startDownload(page);
      await waitJob('running'); const job=await waitJob('done'); assert.equal(job.info.platform,item.platform); assert.equal(job.info.captured,true);
      assert.equal(job.accessMode,'session');assert.equal(job.outputs.length,mode==='both'?2:1);checks.push(`${item.platform} captured ${mode}`);
    }
    if(item.platform==='douyin') {
      const wrong=await inspectSession('https://www.douyin.com/video/7696307124208422159'); assert.equal(wrong.error.code,'SESSION_REQUIRED');
      await openLogin(item.url);
      await local.getByRole('button',{name:'打开登录页',exact:true}).click();
      await local.getByRole('button',{name:'回到目标视频',exact:true}).click();
      await readCaptured();
      checks.push('short share resolution and login navigation');
      await writeFile(join(root,'fail-download'),'fixture');
      await startDownload(page); await waitJob('running'); const attention=await waitJob('awaitingInput'); assert.equal(attention.error.code,'NETWORK');
      await unlink(join(root,'fail-download'));
      const retried=await page.evaluate(()=>window.desktop.retry({useBrowser:false})); assert.equal(retried.ok,true);
      await waitJob('running'); await waitJob('done'); checks.push('session retry');
      await local.getByRole('button',{name:'返回拾片',exact:true}).click();
      assert.equal((await snapshot()).access.find(value=>value.platform===item.platform).ready,true);
      await openLogin(item.url);
      let candidateA;
      for(let index=0;index<100;index++) {
        candidateA=(await snapshot()).access.find(value=>value.platform==='douyin').candidates[0]?.id;
        if(candidateA)break; await new Promise(resolve=>setTimeout(resolve,100));
      }
      assert.ok(candidateA);
      const readA=await inspectSession(item.url,candidateA); assert.equal(readA.ok,true);
      const queuedA=await page.evaluate(info=>window.desktop.enqueue({inspectionId:info.inspectionId,requestId:window.crypto.randomUUID(),mode:'video',qualityId:info.qualities[0].id,useBrowser:false,useSession:true,originalConfirmed:true,allowDuplicate:true}),readA.value);
      assert.equal(queuedA.ok,true); await page.evaluate(()=>window.desktop.taskAction({action:'run'})); await waitJob('running');
      const secondUrl='https://www.douyin.com/video/7696307124208422159';
      await openLogin(secondUrl);
      const secondToolbar = await toolbar();
      let second;
      for(let index=0;index<100;index++) {
        second=(await snapshot()).access.find(value=>value.platform==='douyin');
        if(second?.publicUrl===secondUrl && second.candidates.length)break;
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      assert.equal(second.publicUrl,secondUrl); assert.ok(second.candidates.length);
      if (!second.ready) await secondToolbar.getByRole('button', { name: '使用此会话', exact: true }).click();
      const readB=await inspectSession(secondUrl,second.candidates[0].id); assert.equal(readB.ok,true);
      const queuedB=await page.evaluate(info=>window.desktop.enqueue({inspectionId:info.inspectionId,requestId:window.crypto.randomUUID(),mode:'both',qualityId:info.qualities[0].id,useBrowser:false,useSession:true,originalConfirmed:true}),readB.value);
      assert.equal(queuedB.ok,true);
      for(let index=0;index<200;index++) {
        const state=await snapshot(); if(state.queue.paused && !state.queue.activeIds.length)break;
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      const records=await page.evaluate(()=>window.desktop.history({}));
      for(const id of [queuedA.value.id,queuedB.value.id]) assert.equal(records.value.items.find(value=>value.id===id)?.status,'done');
      checks.push('same-platform A downloading while B is captured and queued');
    }
    if (!await source().inputValue()) await source().fill(item.url);
    await (await openSourceAccess()).getByRole('button',{name:'清除网页会话',exact:true}).click();
    await page.waitForFunction(platform=>window.desktop.snapshot().then(value=>!value.value.access?.some(item=>item.platform===platform)),item.platform);
    assert.equal((await inspectSession(item.url)).error.code,'SESSION_REQUIRED');checks.push(`${item.platform} isolation consent clear`);
  }
  for (const {platform, url} of scenarios) {
    const name = { douyin: '抖音', vimeo: 'Vimeo', twitter: 'X' }[platform];
    await page.getByRole('button', { name: '偏好设置', exact: true }).click();
    const settings = page.getByRole('dialog', { name: '偏好设置' });
    await settings.getByRole('button', { name: '网络与会话' }).click();
    await settings.getByRole('button', { name: '登录' + name, exact: true }).click();
    const local = await toolbar();
    await local.getByRole('button', { name: '使用此会话', exact: true }).click();
    await page.waitForFunction(id => window.desktop.snapshot().then(result =>
      result.value.access.some(session => session.platform === id && session.platformAuthorized)), platform);
    await settings.getByRole('button', { name: '完成', exact: true }).click();
    await source().fill(url);
    assert.ok(await (await openSourceAccess()).getByRole('button', { name: '使用网页会话读取' }).isEnabled());
    if (platform === 'vimeo') {
      await source().fill('https://vimeo.com/76979872');
      await composer().getByRole('button', { name: '开始下载', exact: true }).click();
      await page.waitForFunction(() => window.desktop.snapshot().then(result =>
        result.value.queue.tasks.some(task => task.info.id === '76979872' && task.accessMode === 'session' && task.status === 'done')));
      checks.push('settings authorization used for quick download');

      const botCheck = join(root, 'bot-check');
      await writeFile(botCheck, 'fixture');
      await source().fill(url);
      const recovery = composer().getByRole('button', { name: '网页登录并继续', exact: true });
      await composer().getByRole('button', { name: '预览选项', exact: true }).click();
      await recovery.click();
      const retryToolbar = await toolbar();
      await retryToolbar.getByText(/完成页面验证后，请点击/).waitFor();
      const pending = (await snapshot()).access.find(session => session.platform === platform);
      assert.equal(pending.ready, true);
      assert.equal(pending.authorization.confirmed, false);
      assert.equal(await composer().locator('.video-preview').count(), 0);
      await unlink(botCheck);
      await retryToolbar.getByRole('button', { name: '使用此会话', exact: true }).click();
      await composer().locator('.video-preview').waitFor();
      const authorized = (await snapshot()).access.find(session => session.platform === platform).authorization;
      assert.deepEqual(authorized, { requestId: pending.authorization.requestId, confirmed: true });
      checks.push('an existing platform grant waits for fresh confirmation before retrying a rejected read');

      const remoteUrl = 'https://player.vimeo.com/video' + new URL(url).pathname;
      const remote = app.windows().find(window => window.url() === remoteUrl);
      assert.ok(remote);
      await remote.evaluate(() => window.localStorage.setItem('clipkeep-test-proxy', 'fixture'));
      const route = () => app.evaluate(async ({ webContents }, url) => {
        const page = webContents.getAllWebContents().find(contents => contents.getURL() === url);
        return page?.session.resolveProxy(url);
      }, remoteUrl);
      const oldRoute = await route();
      assert.ok(oldRoute);
      await page.getByRole('button', { name: '偏好设置', exact: true }).click();
      await settings.getByRole('button', { name: '网络与会话' }).click();
      await settings.getByRole('combobox', { name: '代理模式' }).selectOption('direct');
      await page.waitForFunction(() => window.desktop.snapshot().then(({ value }) => value.preferences.proxyMode === 'direct'));
      await settings.getByRole('button', { name: '完成', exact: true }).click();
      await openLogin(url);
      await toolbar();
      let newRoute;
      for (let index = 0; index < 100; index++) {
        newRoute = await route();
        if (newRoute && newRoute !== oldRoute) break;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      assert.ok(newRoute && newRoute !== oldRoute);
      const reopenedPage = app.windows().find(window => window.url() === remoteUrl);
      assert.ok(reopenedPage);
      assert.equal(await reopenedPage.evaluate(() => window.localStorage.getItem('clipkeep-test-proxy')), 'fixture');
      assert.equal((await snapshot()).access.find(session => session.platform === platform).platformAuthorized, true);
      checks.push('reopening the same login target after a proxy change applies the new route and keeps session storage');
    }
    const result = await inspectSession(url);
    assert.ok(result.ok, JSON.stringify(result.error));
    assert.equal((await page.evaluate(id => window.desktop.clearAccess({ platform: id }), platform)).ok, true);
    assert.equal((await inspectSession(url)).error.code, 'SESSION_REQUIRED');
    checks.push(platform + ' settings login, session read and revocation');
  }
  assert.deepEqual(errors,[]);
  await writeFile(`${destination}/ui-session-results.json`,JSON.stringify({passed:true,root,checks,errors,date:new Date().toISOString()},null,2));
  console.log(JSON.stringify({passed:true,checks}));
} catch(error) { await page?.screenshot({path:`${destination}/ui-session-error.png`,fullPage:true}); await writeFile(`${destination}/ui-session-error.json`,JSON.stringify({state:await snapshot(),text:await page.locator('body').innerText()},null,2)); throw error;
} finally { await page?.evaluate(()=>window.desktop.cancel()).catch(()=>{});await app.close();clearTimeout(watchdog); }
