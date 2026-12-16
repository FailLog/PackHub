const test = require('node:test');
const assert = require('node:assert/strict');
const { createDownloadQueue, shouldQueueDownload } = require('../electron/download-queue.cjs');

test('resource checkout and update bypass the package download queue', () => {
  assert.equal(shouldQueueDownload({ kind: 'resource' }), false);
  assert.equal(shouldQueueDownload({ kind: 'package' }), true);
  assert.equal(shouldQueueDownload({}), true);
});

test('runs at most two downloads and starts the next in order', async () => {
  const queue = createDownloadQueue(2);
  const started = [];
  const releases = [];
  const tasks = [1, 2, 3, 4].map((number) => queue.enqueue(() => {
    started.push(number);
    return new Promise((resolve) => { releases[number] = resolve; });
  }));
  assert.deepEqual(started, [1, 2]);
  releases[1]({ success: true });
  await tasks[0].completion;
  assert.deepEqual(started, [1, 2, 3]);
  releases[2]({ success: true });
  await tasks[1].completion;
  assert.deepEqual(started, [1, 2, 3, 4]);
  releases[3]({ success: true });
  releases[4]({ success: true });
  await Promise.all(tasks.map((task) => task.completion));
  assert.equal(queue.active, 0);
});

test('canceling a waiting download frees its queue place without starting it', async () => {
  const queue = createDownloadQueue(1);
  let release;
  const first = queue.enqueue(() => new Promise((resolve) => { release = resolve; }));
  let secondStarted = false;
  const second = queue.enqueue(() => { secondStarted = true; return { success: true }; });
  assert.equal(second.state, 'queued');
  assert.equal(second.cancel(), true);
  assert.deepEqual(await second.completion, { success: false, canceled: true, message: '排队任务已取消' });
  release({ success: true });
  await first.completion;
  assert.equal(secondStarted, false);
});

test('a failed download still starts the next waiting download', async () => {
  const queue = createDownloadQueue(1);
  const first = queue.enqueue(() => { throw new Error('SVN failed'); });
  const second = queue.enqueue(() => ({ success: true }));
  assert.deepEqual(await first.completion, { success: false, message: 'SVN failed' });
  assert.deepEqual(await second.completion, { success: true });
});

test('prioritize moves chosen waiting tasks to the front in the given order', async () => {
  const queue = createDownloadQueue(1);
  const started = [];
  let release;
  const first = queue.enqueue(() => new Promise((resolve) => { started.push('first'); release = resolve; }), 'first');
  const tasks = ['a', 'b', 'c'].map((key) => queue.enqueue(() => { started.push(key); return { success: true }; }, key));
  assert.equal(queue.waiting, 3);
  assert.deepEqual(queue.prioritize(['c', 'a']), ['c', 'a']);
  assert.deepEqual(queue.prioritize(['missing']), []);
  assert.deepEqual(queue.prioritize(null), []);
  release({ success: true });
  await first.completion;
  await Promise.all(tasks.map((task) => task.completion));
  assert.deepEqual(started, ['first', 'c', 'a', 'b']);
  assert.equal(queue.active, 0);
});

test('drag reorder changes the actual waiting order without moving active tasks', async () => {
  const queue = createDownloadQueue(1);
  const started = [];
  let release;
  const active = queue.enqueue(() => new Promise((resolve) => { started.push('active'); release = resolve; }), 'active');
  const tasks = ['a', 'b', 'c'].map((key, index) => queue.enqueue(() => { started.push(key); return { success: true }; }, key, index));
  assert.deepEqual(queue.reorder('c', 'a', false), ['c', 'a', 'b']);
  assert.deepEqual(queue.reorder('c', 'b', true), ['a', 'b', 'c']);
  assert.deepEqual(queue.prioritize(['c']), ['c']);
  assert.deepEqual(queue.order, ['c', 'a', 'b']);
  assert.deepEqual(queue.reorder('c', 'b', true), ['a', 'b', 'c']);
  assert.deepEqual(queue.reorder('active', 'b', false), []);
  assert.deepEqual(queue.reorder('a', 'missing', false), []);
  release({ success: true });
  await active.completion;
  await Promise.all(tasks.map((task) => task.completion));
  assert.deepEqual(started, ['active', 'a', 'b', 'c']);
});

test('package priority order updates waiting downloads without affecting active work', async () => {
  const queue = createDownloadQueue(1);
  let release;
  const active = queue.enqueue(() => new Promise((resolve) => { release = resolve; }), 'active');
  const started = [];
  const tasks = ['a', 'b', 'c'].map((id) => queue.enqueue(() => { started.push(id); return { success: true }; }, id));
  assert.deepEqual(queue.sortByKeys(['c', 'a', 'b']), ['c', 'a', 'b']);
  release({ success: true });
  await active.completion;
  await Promise.all(tasks.map((task) => task.completion));
  assert.deepEqual(started, ['c', 'a', 'b']);
});

test('dragging pending updates can enqueue and order both before a free slot starts either', async () => {
  const queue = createDownloadQueue(2);
  const started = [];
  queue.pause();
  const first = queue.enqueue(() => { started.push('first'); return { success: true }; }, 'first');
  const urgent = queue.enqueue(() => { started.push('urgent'); return { success: true }; }, 'urgent');
  assert.deepEqual(started, []);
  queue.sortByKeys(['urgent', 'first']);
  queue.resume();
  await Promise.all([first.completion, urgent.completion]);
  assert.deepEqual(started, ['urgent', 'first']);
});

test('interrupted cleanup returns to the tail after the urgent queued update', async () => {
  const queue = createDownloadQueue(1);
  const started = [];
  let stopCleanup;
  const cleanup = queue.enqueue(() => new Promise((resolve) => {
    started.push('cleanup');
    stopCleanup = resolve;
  }), 'cleanup');
  const waiting = queue.enqueue(() => { started.push('waiting'); return { success: true }; }, 'waiting');
  const urgent = queue.enqueue(() => { started.push('urgent'); return { success: true }; }, 'urgent');
  queue.pause();
  assert.deepEqual(queue.prioritize(['urgent']), ['urgent']);
  stopCleanup({ success: false, canceled: true });
  await cleanup.completion;
  const resumed = queue.enqueue(() => { started.push('cleanup-resumed'); return { success: true }; }, 'cleanup', Number.MAX_SAFE_INTEGER);
  queue.resume();
  await Promise.all([urgent.completion, waiting.completion, resumed.completion]);
  assert.deepEqual(started, ['cleanup', 'urgent', 'waiting', 'cleanup-resumed']);
});
