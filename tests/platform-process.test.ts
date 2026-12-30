import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAppRunner, COOKIE_PIPE_PATH, inputArguments } from '../electron/process';
import { prepareEphemeralInputs, withEphemeralInputs } from '../electron/process/ephemeral';
import { executableName, isYtdlpBinary, processEnvironment, windowsTaskkill } from '../electron/process/platform';
import { createSessionRunner } from '../electron/access/runner';
import { detectTools } from '../electron/tools';

test('Windows runner uses OS directories and invokes taskkill with a PID and process-tree flags', () => {
  const environment = { SystemRoot: 'D:\\Windows', PATH: 'C:\\untrusted', NODE_OPTIONS: 'untrusted', TEMP: 'D:\\Temp' };
  const env = processEnvironment('win32', environment);
  assert.equal(env.PATH, 'D:\\Windows\\System32;D:\\Windows');
  assert.equal(env.COMSPEC, 'D:\\Windows\\System32\\cmd.exe');
  assert.equal(env.TEMP, 'D:\\Temp');
  assert.equal(env.NODE_OPTIONS, undefined);
  assert.equal(processEnvironment('win32', { SystemRoot: 'C:\\Windows;C:\\untrusted' }).SystemRoot, 'C:\\Windows');
  assert.deepEqual(windowsTaskkill(132, false, environment), {
    executable: 'D:\\Windows\\System32\\taskkill.exe', args: ['/PID', '132', '/T'],
  });
  assert.deepEqual(windowsTaskkill(132, true, environment).args, ['/PID', '132', '/T', '/F']);
});

test('parser names and bundle paths support spaces and Windows executable extensions', async () => {
  const parser = 'C:\\Users\\Sample\\tools\\current\\yt-dlp.exe';
  const bundle = 'C:\\Program Files\\拾片\\resources';
  assert.equal(isYtdlpBinary(parser), true);
  assert.equal(isYtdlpBinary('/bundle/yt-dlp'), true);
  assert.equal(isYtdlpBinary('/bundle/other-yt-dlp'), false);
  assert.equal(executableName('ffprobe', 'win32'), 'ffprobe.exe');
  const tools = await detectTools(parser, async binary => binary === parser ? '2026.08.19' :
    binary.endsWith('node.exe') ? 'v24.21.0' : 'ffmpeg version 8.2.0', async paths => paths[0], {},
  { platform: 'win32', bundledDirectory: bundle });
  assert.deepEqual(tools.map(tool => tool.path), [parser, ...['ffmpeg', 'ffprobe', 'node'].map(name => `${bundle}\\${name}.exe`)]);
  assert.ok(tools.every(tool => tool.ready));
});

test('Windows session runner preserves the public proxy requirement and keeps input values out of argv', async () => {
  const url = 'https://vimeo.com/123';
  const windows = createSessionRunner(async (_binary, args, options) => {
    assert.ok(options?.pipeInput?.includes('sample-value'));
    assert.equal(options?.network, 'public');
    assert.deepEqual(inputArguments(args, 'C:\\profile\\input.json', 'C:\\profile\\input.txt'), [
      '--config-locations', '-', '--cookies', 'C:\\profile\\input.txt', '--load-info-json', 'C:\\profile\\input.json',
    ]);
    assert.equal(args.includes(COOKIE_PIPE_PATH), true);
    return '';
  }, { active: () => true, cookies: async () => [{
    domain: 'vimeo.com', path: '/', secure: true, session: true, name: 'sample', value: 'sample-value',
  }], userAgent: 'Fixture', referer: url });
  await windows('C:\\local\\yt-dlp.exe', ['--', url]);
});

test('ephemeral inputs are distinct across concurrent operations and removed after success, rejection and restart', async t => {
  const root = await mkdtemp(join(tmpdir(), 'clipkeep-ephemeral-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = await Promise.allSettled([
    withEphemeralInputs(root, { cookie: 'fixture-one', media: '{}' }, async paths => {
      assert.equal(await readFile(paths.cookie!, 'utf8'), 'fixture-one');
      assert.equal(await readFile(paths.media!, 'utf8'), '{}');
      return paths.cookie;
    }),
    withEphemeralInputs(root, { cookie: 'fixture-two' }, async paths => {
      assert.equal(await readFile(paths.cookie!, 'utf8'), 'fixture-two');
      throw new Error('fixture rejected');
    }),
  ]);
  assert.equal(files[0].status, 'fulfilled');
  assert.equal(files[1].status, 'rejected');
  const ephemeral = join(root, 'ephemeral');
  assert.deepEqual(await readdir(ephemeral), []);
  await writeFile(join(ephemeral, `input-${randomUUID()}.txt`), 'abandoned fixture');
  await writeFile(join(ephemeral, 'keep.txt'), 'unrelated fixture');
  await prepareEphemeralInputs(root);
  assert.deepEqual(await readdir(ephemeral), ['keep.txt']);
});

test('ephemeral channel fails closed when the application data slot is unavailable', async t => {
  const root = await mkdtemp(join(tmpdir(), 'clipkeep-ephemeral-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'ephemeral'), '');
  await assert.rejects(prepareEphemeralInputs(root), { code: 'SESSION_STORAGE' });
  await assert.rejects(withEphemeralInputs(root, { cookie: 'fixture' }, async () => assert.fail('spawned')),
    { code: 'SESSION_STORAGE' });
});

test('Windows App runner passes session and captured input to the child and cleans them after cancellation',
  { skip: process.platform !== 'win32', timeout: 12000 }, async t => {
    const root = await mkdtemp(join(tmpdir(), '拾片 fixture '));
    t.after(() => rm(root, { recursive: true, force: true }));
    await mkdir(join(root, 'ephemeral'));
    await writeFile(join(root, 'ephemeral', `input-${randomUUID()}.json`), '{}');
    const runner = await createAppRunner(root);
    assert.deepEqual(await readdir(join(root, 'ephemeral')), []);
    const script = join(root, 'child.cjs');
    await writeFile(script, `
      const fs = require('node:fs');
      const [cookieFlag, cookie, mediaFlag, media] = process.argv.slice(2);
      if (cookieFlag !== '--cookies' || fs.readFileSync(cookie, 'utf8') !== 'fixture-cookie') process.exit(2);
      if (mediaFlag !== '--load-info-json' || fs.readFileSync(media, 'utf8') !== '{}') process.exit(3);
      const { spawn } = require('node:child_process');
      const worker = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 9000)'], { stdio: 'inherit', windowsHide: true });
      worker.on('spawn', () => console.log('ready ' + worker.pid));
      setInterval(() => {}, 1000);
    `);
    const controller = new AbortController();
    let workerPid = 0;
    await assert.rejects(runner(process.execPath, [script, '--cookies', COOKIE_PIPE_PATH, '--', 'https://example.com/'], {
      signal: controller.signal, timeout: 6000, pipeInput: 'fixture-cookie', mediaInput: '{}',
      onLine: line => {
        const ready = /^ready (\d+)$/.exec(line);
        if (!ready) return;
        workerPid = Number(ready[1]);
        controller.abort();
      },
    }), { code: 'CANCELLED' });
    assert.ok(workerPid > 0);
    assert.throws(() => process.kill(workerPid, 0), { code: 'ESRCH' });
    assert.deepEqual(await readdir(join(root, 'ephemeral')), []);
  });
