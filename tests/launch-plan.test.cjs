const test = require('node:test');
const assert = require('node:assert/strict');
const { validateLaunchPlan, windowSlot, windowLaunchArgs, multiLaunchSaveFolder } = require('../electron/launch-plan.cjs');

test('validates independent accounts and custom dimensions', () => {
  assert.deepEqual(validateLaunchPlan({ count: '3', startNumber: '12', accounts: ['a', 'b', 'c'], custom: true, width: '1280', height: '720', separateSaves: true }), { count: 3, startNumber: 12, accounts: ['a', 'b', 'c'], custom: true, width: 1280, height: 720, separateSaves: true });
  assert.throws(() => validateLaunchPlan({ count: 9, startNumber: 1, accounts: [] }), /1 到 8/);
  assert.throws(() => validateLaunchPlan({ count: 2, startNumber: 1, accounts: ['a', 'a'] }), /不同/);
  assert.throws(() => validateLaunchPlan({ count: 1, startNumber: 1, accounts: ['a', 'b'] }), /多于/);
  assert.throws(() => validateLaunchPlan({ count: 3, startNumber: 1, accounts: ['a', 'b'] }), /账号数量/);
  assert.throws(() => validateLaunchPlan({ count: 1, startNumber: 0, accounts: [] }), /起始编号/);
  assert.throws(() => validateLaunchPlan({ count: 1, startNumber: 1, accounts: ['a'], custom: true, width: 300, height: 720 }), /窗口宽度/);
  assert.throws(() => validateLaunchPlan({ count: 2, startNumber: 1, accounts: [], custom: true, width: 1216, height: 684 }), /游戏支持的分辨率/);
});

test('custom game-supported dimensions are passed through without scaling', () => {
  const area = { x: 100, y: 40, width: 1920, height: 1080 };
  for (const count of [3, 4]) {
    const slots = Array.from({ length: count }, (_, index) => windowSlot(area, index, count, true, 1280, 720));
    for (const slot of slots) {
      assert.deepEqual({ width: slot.width, height: slot.height }, { width: 1280, height: 720 });
      assert.ok(slot.x >= area.x && slot.y >= area.y);
      assert.ok(slot.x + slot.width <= area.x + area.width);
      assert.ok(slot.y + slot.height <= area.y + area.height);
    }
  }
});

test('default slots use the game-supported 1280x720 mode', () => {
  const area = { x: 0, y: 0, width: 2560, height: 1392 };
  const slots = Array.from({ length: 4 }, (_, index) => windowSlot(area, index, 4));
  for (const slot of slots) {
    assert.deepEqual({ width: slot.width, height: slot.height }, { width: 1280, height: 720 });
  }
});

test('default multi-launch leaves the game command line unchanged', () => {
  const area = { x: 0, y: 0, width: 2560, height: 1392 };
  for (const count of [2, 3, 4]) {
    const slots = Array.from({ length: count }, (_, index) => windowSlot(area, index, count));
    assert.equal(slots.length, count);
    for (const slot of slots) {
      assert.deepEqual(windowLaunchArgs(slot), []);
    }
    assert.equal(new Set(slots.map(({ x, y }) => `${x},${y}`)).size, count);
  }
});

test('independent multi-launch data uses Unreal user directory arguments', () => {
  const slot = { width: 960, height: 540 };
  const folder = 'C:\\Users\\Wei Shen\\AppData\\Local\\PackageHub\\instance-saves\\one';
  assert.deepEqual(windowLaunchArgs(slot, folder), ['-SaveToUserDir', `-UserDir=${folder}`]);
  assert.deepEqual(windowLaunchArgs(slot), []);
});

test('multi-launch defaults to the same user data directory as direct folder launch', () => {
  const plan = validateLaunchPlan({ count: 2, startNumber: 1, accounts: [] });
  assert.equal(plan.separateSaves, false);
  assert.deepEqual(windowLaunchArgs({ width: 1280, height: 720 }, plan.separateSaves ? 'C:\\isolated' : ''), []);
  assert.deepEqual(windowLaunchArgs({ width: 1280, height: 720 }, 'C:\\isolated').slice(-2), [
    '-SaveToUserDir', '-UserDir=C:\\isolated'
  ]);
});

test('selected accounts keep separate game data independent of window order', () => {
  const root = 'C:\\PackageHub';
  const first = multiLaunchSaveFolder(root, 'package-1', 1, 'account-a', false);
  assert.equal(first, multiLaunchSaveFolder(root, 'package-1', 3, 'account-a', false));
  assert.notEqual(first, multiLaunchSaveFolder(root, 'package-1', 1, 'account-b', false));
  assert.equal(multiLaunchSaveFolder(root, 'package-1', 1, '', false), '');
  assert.notEqual(multiLaunchSaveFolder(root, 'package-1', 1, '', true), '');
});
