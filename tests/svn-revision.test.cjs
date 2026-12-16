const test = require('node:test');
const assert = require('node:assert/strict');
const { rollbackArgs } = require('../electron/svn-revision.cjs');

test('SVN rollback uses a bounded numeric revision and an explicit path separator', () => {
  assert.deepEqual(rollbackArgs(' 123 ', 'D:\\Packages\\Dev'), ['--non-interactive', 'update', '-r', '123', '--', 'D:\\Packages\\Dev']);
  for (const value of ['0', '-1', 'HEAD', '1 --force', '2147483648', '', '1.5']) {
    assert.throws(() => rollbackArgs(value, 'D:\\Packages\\Dev'), /修订号/);
  }
});
