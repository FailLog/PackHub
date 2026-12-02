const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { preflightStorage } = require('../electron/lightweight-sync.cjs');
const { createMemoryBudget, createWriteGate, catCommandLength, downloadGroups } = require('../electron/lightweight-transfer.cjs');

const pause = () => new Promise((resolve) => setTimeout(resolve, 20));

test('storage preflight probes writes and reserves five percent free space', async () => {
  const root = await fs.mkdtemp(path.join(__dirname, '.tmp-preflight-'));
  try {
    const messages = [];
    const result = await preflightStorage(root, 100 * 1024 ** 2, '下载', (item) => messages.push(item.message),
      async () => ({ bsize: 4096, bavail: 100000 }));
    assert.equal(result.required, 100 * 1024 ** 2 + 5 * 1024 ** 2);
    assert.match(messages[0], /磁盘检查/);
    assert.deepEqual(await fs.readdir(root), []);
    await assert.rejects(preflightStorage(root, 100 * 1024 ** 2, '下载', null,
      async () => ({ bsize: 4096, bavail: 100 })), /磁盘空间不足/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('storage preflight reports a directory it cannot create', async () => {
  const root = await fs.mkdtemp(path.join(__dirname, '.tmp-preflight-file-'));
  try {
    const blocker = path.join(root, 'blocker');
    await fs.writeFile(blocker, 'x');
    await assert.rejects(preflightStorage(path.join(blocker, 'child'), 1024, '下载', null,
      async () => ({ bsize: 4096, bavail: 100000 })));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('memory budget waits below the high watermark before reserving again', async () => {
  const budget = createMemoryBudget(100, null);
  const first = await budget.reserve(60);
  let granted = false;
  const second = budget.reserve(20).then((release) => { granted = true; return release; });
  await pause();
  assert.equal(granted, false, 'second reservation must wait while usage is above the high watermark');
  first();
  await second;
  budget.close();
});

test('memory budget rejects a reservation larger than the whole budget', async () => {
  const budget = createMemoryBudget(100, null);
  await assert.rejects(budget.reserve(101), /exceeds memory budget/);
  budget.close();
});

test('write gate allows four small writes and keeps a large write exclusive', async () => {
  const gate = createWriteGate(null);
  const releases = [];
  for (let index = 0; index < 4; index++) releases.push(await gate.acquire(1024));
  let fifthGranted = false;
  const fifth = gate.acquire(1024).then((release) => { fifthGranted = true; return release; });
  await pause();
  assert.equal(fifthGranted, false);
  releases.shift()();
  const fifthRelease = await fifth;
  let largeGranted = false;
  const large = gate.acquire(100 * 1024 ** 2).then((release) => { largeGranted = true; return release; });
  await pause();
  assert.equal(largeGranted, false, 'large write must wait for active small writes');
  while (releases.length) releases.shift()();
  fifthRelease();
  const largeRelease = await large;
  largeRelease();
  gate.close();
});

test('write gate yields to a waiting large write after a small-write batch', async () => {
  const gate = createWriteGate(null);
  for (let index = 0; index < 9; index++) (await gate.acquire(64 * 1024 ** 2))();
  const held = await gate.acquire(64 * 1024 ** 2);
  let largeGranted = false;
  const large = gate.acquire(100 * 1024 ** 2).then((release) => { largeGranted = true; return release; });
  const pendingSmall = gate.acquire(1024);
  await pause();
  assert.equal(largeGranted, false, 'large write must wait for the active small write');
  held();
  const largeRelease = await large;
  assert.equal(largeGranted, true, 'large write takes over after the small-write batch');
  largeRelease();
  (await pendingSmall)();
  gate.close();
});

test('batch grouping counts UTF-16 command length and respects the limit', () => {
  const url = (name) => `https://example.invalid/${name}@999999999999`;
  assert.equal(catCommandLength([url('a')]), Buffer.byteLength(`${url('a')}@999999999999`, 'utf16le'));
  const entries = Array.from({ length: 5 }, (_, index) => [`wide-${index}-${'x'.repeat(6000)}`, { size: 1 }]);
  const groups = downloadGroups(entries, (name) => url(name));
  assert.ok(groups.length > 1, 'long Unicode URLs force multiple cat batches');
  for (const group of groups) assert.ok(catCommandLength(group.map(([name]) => url(name))) <= 24000);
});
