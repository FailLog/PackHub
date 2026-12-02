const test = require('node:test');
const assert = require('node:assert/strict');
const { validateLaunchPlan, windowSlot, windowLaunchArgs } = require('../electron/launch-plan.cjs');

test('validates independent accounts and custom dimensions', () => {
  assert.deepEqual(validateLaunchPlan({ count: '3', startNumber: '12', accounts: ['a', 'b', 'c'], custom: true, width: '1280', height: '720', separateSaves: true }), { count: 3, startNumber: 12, accounts: ['a', 'b', 'c'], custom: true, width: 1280, height: 720, separateSaves: true });
  assert.throws(() => validateLaunchPlan({ count: 9, startNumber: 1, accounts: [] }), /1 到 8/);
  assert.throws(() => validateLaunchPlan({ count: 2, startNumber: 1, accounts: ['a', 'a'] }), /不同/);
  assert.throws(() => validateLaunchPlan({ count: 1, startNumber: 1, accounts: ['a', 'b'] }), /多于/);
  assert.throws(() => validateLaunchPlan({ count: 3, startNumber: 1, accounts: ['a', 'b'] }), /账号数量/);
  assert.throws(() => validateLaunchPlan({ count: 1, startNumber: 0, accounts: [] }), /起始编号/);
  assert.throws(() => validateLaunchPlan({ count: 1, startNumber: 1, accounts: ['a'], custom: true, width: 300, height: 720 }), /窗口宽度/);
});

test('custom dimensions fit each tile without overlapping neighboring windows', () => {
  const area = { x: 100, y: 40, width: 1920, height: 1080 };
  for (const count of [3, 4]) {
    const slots = Array.from({ length: count }, (_, index) => windowSlot(area, index, count, true, 1280, 720));
    for (const slot of slots) {
      assert.deepEqual({ width: slot.width, height: slot.height }, { width: 960, height: 540 });
      assert.ok(slot.x >= area.x && slot.y >= area.y);
      assert.ok(slot.x + slot.width <= area.x + area.width);
      assert.ok(slot.y + slot.height <= area.y + area.height);
    }
    for (let left = 0; left < count; left++) for (let right = left + 1; right < count; right++) {
      const a = slots[left]; const b = slots[right];
      assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
    }
  }
});

test('default slots tile within a nonzero screen work area', () => {
  const area = { x: 100, y: 40, width: 1920, height: 1080 };
  const slots = Array.from({ length: 4 }, (_, index) => windowSlot(area, index, 4));
  assert.deepEqual(slots, [
    { x: 100, y: 40, width: 960, height: 540 },
    { x: 1060, y: 40, width: 960, height: 540 },
    { x: 100, y: 580, width: 960, height: 540 },
    { x: 1060, y: 580, width: 960, height: 540 }
  ]);
});

test('three and four instances receive windowed arguments sized to their own slots', () => {
  const area = { x: 100, y: 40, width: 1920, height: 1080 };
  for (const count of [3, 4]) {
    const slots = Array.from({ length: count }, (_, index) => windowSlot(area, index, count));
    assert.equal(slots.length, count);
    for (const slot of slots) {
      assert.equal(slot.width, 960);
      assert.equal(slot.height, 540);
      assert.deepEqual(windowLaunchArgs(slot), ['-windowed', '-ResX=960', '-ResY=540']);
    }
    assert.equal(new Set(slots.map(({ x, y }) => `${x},${y}`)).size, count);
  }
});
