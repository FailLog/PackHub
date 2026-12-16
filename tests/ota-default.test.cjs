const test = require('node:test');
const assert = require('node:assert/strict');
const { applyOtaDefault } = require('../electron/ota-default.cjs');

test('restores packaged OTA address for an older profile marked migrated but left blank', () => {
  const data = { otaUrl: '', otaDefaultApplied: true };
  applyOtaDefault(data, 'http://192.168.50.122:8765');
  assert.equal(data.otaUrl, 'http://192.168.50.122:8765');
  assert.equal(data.otaDefaultApplied, true);
});

test('preserves a user configured OTA address', () => {
  const data = { otaUrl: 'http://10.0.0.8:9000' };
  applyOtaDefault(data, 'http://192.168.50.122:8765');
  assert.equal(data.otaUrl, 'http://10.0.0.8:9000');
});
