const test = require('node:test');
const assert = require('node:assert/strict');
const { distributionConfig } = require('../electron/distribution-config.cjs');
const packageConfig = require('../package.json');

test('distribution config only provides defaults, not a build-time OTA role', () => {
  const config = distributionConfig();
  assert.equal(typeof config, 'object');
  assert.equal(Object.hasOwn(config, 'otaRole'), false);
});

test('portable launches unpack into separate temporary directories', () => {
  assert.equal(packageConfig.build.portable.unpackDirName, true);
});
