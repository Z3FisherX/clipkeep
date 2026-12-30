import test from 'node:test';
import assert from 'node:assert/strict';
import { access, appendFile, rename, symlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { trashTaskOutputs } from '../electron/files/trash';
import { fixture, add, completed } from './fixtures/queue';

test('moved outputs have a file-specific error while their task folder remains usable', async () => {
  const { queue } = await fixture(); const task = await add(queue);
  await queue.action({ action: 'run' }); await completed(queue);
  const output = task.outputs[0]; await rename(output, output + '.moved');
  await assert.rejects(queue.taskPath(task.id, 0), { code: 'FILE', message: '文件位置已变化，请打开任务文件夹检查。' });
  assert.equal(await queue.taskPath(task.id), task.directory);
  await rename(output + '.moved', output); assert.equal(await queue.taskPath(task.id, 0), output);
  await rename(task.directory, task.directory + '.moved');
  await assert.rejects(queue.taskPath(task.id), { code: 'FILE', message: '任务文件夹位置已变化，请在原保存位置查找。' });
});

test('file recovery preserves symlink and path-ownership checks and handles ENOTDIR', async () => {
  const { queue, root } = await fixture(); const task = await add(queue);
  await queue.action({ action: 'run' }); await completed(queue);
  const output = task.outputs[0], outside = join(root, 'outside.mp4');
  await writeFile(outside, 'outside'); await rename(output, output + '.saved');
  await symlink(outside, output, 'file'); await assert.rejects(queue.taskPath(task.id, 0), { code: 'FILE' });
  task.outputs = [outside]; await assert.rejects(queue.taskPath(task.id, 0), { code: 'FILE' });
  task.outputs = [join(output + '.saved', 'nested.mp4')];
  await assert.rejects(queue.taskPath(task.id, 0), { code: 'FILE' });
});

test('all dual outputs are checked before moving the first one', async () => {
  const { queue } = await fixture();
  const task = await add(queue, undefined, { mode: 'both' });
  await queue.action({ action: 'run' }); await completed(queue);
  assert.equal(task.outputs.length, 2);
  await appendFile(task.outputs[1], 'edited');
  const originalOutputs = [...task.outputs];
  const move = async (path: string) => { await rename(path, path + '.trashed'); };
  const save = async () => { assert.fail('preflight must not change disk or task state'); };
  await assert.rejects(trashTaskOutputs(task, { keepRecovery: true, trashName: '废纸篓', move, save }), {
    code: 'FILE_IDENTITY', message: /\.m4a.*本次未移动任何成品/,
  });
  await Promise.all(originalOutputs.map(path => access(path)));
  assert.deepEqual(task.outputs, originalOutputs);
  assert.equal(task.status, 'done');
});

test('partial trash failure persists remaining outputs and identifies what was moved', async () => {
  const { create, queue } = await fixture();
  const task = await add(queue, undefined, { mode: 'both' });
  await queue.action({ action: 'run' }); await completed(queue);
  const [video, audio] = task.outputs;
  const move = async (path: string) => {
    if (path === audio) throw new Error('simulated failure from the system trash');
    await rename(path, path + '.trashed');
  };
  await assert.rejects(trashTaskOutputs(task, { keepRecovery: false, trashName: '废纸篓', move, save: () => queue.model.save() }), {
    code: 'OUTPUT_DELETE_PARTIAL', message: /已将.*\.mp4.*移入废纸篓.*未移走.*\.m4a/,
  });
  await assert.rejects(access(video), { code: 'ENOENT' });
  await access(video + '.trashed'); await access(audio);
  await access(join(task.directory, '.work/source.mp4'));
  const reopened = create(); await reopened.initialize();
  const remaining = reopened.task(task.id);
  assert.equal(remaining.error?.code, 'OUTPUT_DELETE_PARTIAL');
  assert.equal(remaining.status, 'failed');
  assert.deepEqual(remaining.outputs, [audio]);
  assert.deepEqual(Object.keys(remaining.checksums ?? {}), [basename(audio)]);
  assert.equal(await reopened.taskPath(task.id, 0), audio);

  await trashTaskOutputs(remaining, {
    keepRecovery: true, trashName: '废纸篓',
    move: path => rename(path, path + '.trashed'), save: () => reopened.model.save(),
  });
  assert.ok(remaining.trashed);
  assert.equal(remaining.error, undefined);
  await access(audio + '.trashed');
});
