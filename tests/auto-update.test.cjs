const test = require('node:test');
const assert = require('node:assert/strict');
const { createAutoUpdater } = require('../electron/auto-update.cjs');

test('checks fresh remote state and only updates enabled packages with new content', async () => {
  const started = [];
  const checked = [];
  const packages = [
    { id: 'unknown', autoUpdate: true },
    { id: 'current', autoUpdate: true, state: 'current' },
    { id: 'off', autoUpdate: false, state: 'available' },
    { id: 'busy', autoUpdate: true, state: 'available', busy: true },
  ];
  const updater = createAutoUpdater({
    candidates: () => packages,
    check: async (id) => { checked.push(id); return { available: id === 'unknown' || id === 'off' }; },
    update: (id) => started.push(id),
    onError: (error) => { throw error; },
  });

  await updater.run();
  assert.deepEqual(started, ['unknown']);
  assert.deepEqual(checked.sort(), ['current', 'off', 'unknown']);
});

test('one failed package does not block later automatic updates', async () => {
  const started = [];
  const errors = [];
  const updater = createAutoUpdater({
    concurrency: 1,
    candidates: () => [{ id: 'bad', autoUpdate: true }, { id: 'good', autoUpdate: true }],
    check: async () => ({ available: true }),
    update: (id) => { if (id === 'bad') throw new Error('locked'); started.push(id); },
    onError: (error) => errors.push(error.message),
  });

  await updater.run();
  assert.deepEqual(started, ['good']);
  assert.deepEqual(errors, ['locked']);
});

test('limits simultaneous updates and continues with the rest of the queue', async () => {
  const started = [];
  let release;
  const updater = createAutoUpdater({
    concurrency: 1,
    candidates: () => [{ id: 'first', autoUpdate: true }, { id: 'second', autoUpdate: true }],
    check: async () => ({ available: true }),
    update: (id) => {
      started.push(id);
      if (id === 'first') return new Promise((resolve) => { release = resolve; });
    },
    onError: (error) => { throw error; },
  });

  const cycle = updater.run();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(started, ['first']);
  release();
  await cycle;
  assert.deepEqual(started, ['first', 'second']);
});

test('resource auto update starts after its check without waiting for package checks or queue slots', async () => {
  const started = [];
  let releasePackage, releasePackageCheck;
  const items = [
    { id: 'package', autoUpdate: true },
    { id: 'slow-check', autoUpdate: true },
    { id: 'resource', autoUpdate: true, bypassQueue: true },
  ];
  const updater = createAutoUpdater({
    concurrency: 1,
    candidates: () => items,
    check: (id) => id === 'slow-check' ? new Promise((resolve) => { releasePackageCheck = resolve; }) : Promise.resolve({ available: true }),
    update: (id) => { started.push(id); if (id === 'package') return new Promise((resolve) => { releasePackage = resolve; }); },
    onError: (error) => { throw error; },
  });
  const cycle = updater.run();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(started.includes('resource'), 'resource must start before the slow package check completes');
  releasePackageCheck({ available: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(started.includes('resource'), 'resource must not consume a package queue slot');
  releasePackage();
  await cycle;
});

test('cancel skips an automatic update waiting for a package slot', async () => {
  const started = [];
  let releaseFirst;
  const updater = createAutoUpdater({
    concurrency: 1,
    candidates: () => [{ id: 'first', autoUpdate: true }, { id: 'waiting', autoUpdate: true }],
    check: async () => ({ available: true }),
    update: (id) => { started.push(id); if (id === 'first') return new Promise((resolve) => { releaseFirst = resolve; }); },
    onError: (error) => { throw error; },
  });
  const cycle = updater.run();
  await new Promise((resolve) => setImmediate(resolve));
  updater.cancel('waiting');
  releaseFirst();
  await cycle;
  assert.deepEqual(started, ['first']);
});

test('automatic updates follow candidate priority after checks finish', async () => {
  const started = [];
  const updater = createAutoUpdater({
    concurrency: 1,
    candidates: () => [{ id: 'low', autoUpdate: true, priority: 3 }, { id: 'high', autoUpdate: true, priority: 0 }],
    check: async () => ({ available: true }),
    update: (id) => { started.push(id); },
    onError: (error) => { throw error; },
  });
  await updater.run();
  assert.deepEqual(started, ['high', 'low']);
});

test('a waiting automatic update can be moved ahead while another runs', async () => {
  const started = [];
  let release;
  const updater = createAutoUpdater({
    concurrency: 1,
    candidates: () => ['active', 'a', 'b'].map((id, priority) => ({ id, autoUpdate: true, priority })),
    check: async () => ({ available: true }),
    update: (id) => { started.push(id); if (id === 'active') return new Promise((resolve) => { release = resolve; }); },
    onError: (error) => { throw error; },
  });
  const cycle = updater.run();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(updater.reorder('b', 'a', false), ['b', 'a']);
  release();
  await cycle;
  assert.deepEqual(started, ['active', 'b', 'a']);
});

test('starts every enabled package together when concurrency is not limited', async () => {
  const started = [];
  const packages = Array.from({ length: 12 }, (_, index) => ({ id: 'package-' + index, autoUpdate: true }));
  const updater = createAutoUpdater({
    candidates: () => packages,
    check: async () => ({ available: true }),
    update: (id) => started.push(id),
    onError: (error) => { throw error; },
  });

  const cycle = updater.run();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(started.length, 12);
  await cycle;
});

test('startup and periodic runs update while enabled and stop cleanly', async () => {
  let tick;
  let runs = 0;
  let cleared = false;
  const updater = createAutoUpdater({
    candidates: () => [{ id: 'package', autoUpdate: true }],
    check: async () => ({ available: true }),
    update: () => { runs++; },
    onError: (error) => { throw error; },
    setIntervalFn: (callback, ms) => { tick = callback; assert.equal(ms, 600000); return 7; },
    clearIntervalFn: (id) => { assert.equal(id, 7); cleared = true; },
  });

  updater.start(600000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(runs, 1);
  tick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(runs, 2);
  updater.stop();
  assert.equal(cleared, true);
});

test('periodic timer honors a custom interval without forcing a startup run', async () => {
  let tick;
  let runs = 0;
  const updater = createAutoUpdater({
    candidates: () => [{ id: 'package', autoUpdate: true }],
    check: async () => ({ available: true }),
    update: () => { runs++; },
    onError: (error) => { throw error; },
    setIntervalFn: (callback, ms) => { tick = callback; assert.equal(ms, 47000); return 1; },
    clearIntervalFn: () => {},
  });
  updater.start(47000, { runImmediately: false });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(runs, 0);
  tick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(runs, 1);
  updater.stop();
});

test('unchanged periodic checks do not run update or emit download queue states', async () => {
  const phases = [];
  let checks = 0;
  let updates = 0;
  const updater = createAutoUpdater({
    candidates: () => [{ id: 'same', autoUpdate: true }],
    check: async () => { checks++; return { available: false }; },
    update: () => { updates++; },
    onError: (error) => { throw error; },
    onState: (_id, phase) => phases.push(phase),
  });
  await updater.run(); await updater.run();
  assert.equal(checks, 2);
  assert.equal(updates, 0);
  assert.equal(phases.includes('queued'), false);
});

test('opting out while a check is running prevents a late automatic download', async () => {
  let finishCheck;
  let updates = 0;
  const item = { id: 'package', autoUpdate: true };
  const updater = createAutoUpdater({
    candidates: () => [item],
    check: () => new Promise((resolve) => { finishCheck = resolve; }),
    update: () => { updates++; },
    onError: (error) => { throw error; },
  });
  const first = updater.run();
  await new Promise((resolve) => setImmediate(resolve));
  const overlapping = updater.run();
  item.autoUpdate = false;
  finishCheck({ available: true });
  await Promise.all([first, overlapping]);
  assert.equal(updates, 0);
});

test('a cleanup requirement prevents updates even when remote changes are present', async () => {
  let updates = 0;
  const updater = createAutoUpdater({
    candidates: () => [{ id: 'locked', autoUpdate: true }],
    check: async () => ({ available: true, cleanupRequired: true }),
    update: () => { updates++; },
    onError: (error) => { throw error; },
  });
  await updater.run();
  assert.equal(updates, 0);
});
