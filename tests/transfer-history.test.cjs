const test = require('node:test');
const assert = require('node:assert/strict');
const { restoreTransferHistory, snapshotTransferHistory } = require('../electron/transfer-history.cjs');

test('restores completed transfer records and marks unfinished tasks interrupted', () => {
  const saved = [
    { id: 'done', state: 'done', events: [{ message: 'ok' }] },
    { id: 'active', state: 'running', events: [] },
    { id: 'canceling', state: 'canceling', events: [] },
  ];
  const restored = restoreTransferHistory(saved);
  assert.deepEqual(restored.map(({ id, state, message }) => ({ id, state, message })), [
    { id: 'done', state: 'done', message: undefined },
    { id: 'active', state: 'interrupted', message: '应用退出时任务仍在运行，记录已中断' },
    { id: 'canceling', state: 'interrupted', message: '应用退出时任务仍在运行，记录已中断' },
  ]);
  assert.ok(restored[1].finishedAt);
  assert.ok(restored[2].finishedAt);
  assert.equal(saved[1].state, 'running');
});

test('persists only the latest thirty records and bounds retained output events', () => {
  const records = Array.from({ length: 35 }, (_, id) => ({ id: String(id), events: Array.from({ length: 125 }, (_, n) => ({ message: String(n) })) }));
  const snapshot = snapshotTransferHistory(records);
  assert.equal(snapshot.length, 30);
  assert.equal(snapshot[0].id, '0');
  assert.equal(snapshot[0].events.length, 120);
  assert.equal(snapshot[0].events[0].message, '0');
  assert.equal(snapshot[0].events.at(-1).message, '124');
});
