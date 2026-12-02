const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
process.env.PACKAGEHUB_PRESETS_FILE = path.join(__dirname, 'fixtures/private-presets.json');
const { builtInResourcePresets } = require('../electron/package-catalog.cjs');

test('built-in resource presets cover battle servers and config tables', () => {
  const presets = builtInResourcePresets();
  assert.equal(presets.length, 3);
  assert.ok(presets.every((item) => item.kind === 'resource' && /^https?:\/\//.test(item.url)));
  const types = new Set(presets.map((item) => item.resourceType));
  assert.ok(types.has('server'), '战斗服资源缺失');
  assert.ok(types.has('config'), '配置表资源缺失');
  assert.ok(presets.some((item) => item.resourceType === 'config' && item.name.includes('配置表')));
  assert.ok(presets.some((item) => item.resourceType === 'server' && item.name.includes('战斗服')));
  assert.equal(new Set(presets.map((item) => item.id)).size, presets.length, '预设 ID 必须唯一');
});
