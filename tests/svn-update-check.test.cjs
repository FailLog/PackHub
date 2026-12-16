const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSvnStatus, needsSvnCleanup } = require('../electron/svn-update-check.cjs');

test('repository-wide revision changes and local edits do not imply a new package', () => {
  const status = parseSvnStatus('<status><target path="package"><entry path="local.ini"><wc-status item="modified" props="normal" revision="42"/></entry><against revision="99"/></target></status>');
  assert.equal(status.available, false);
  assert.deepEqual(status.changes, []);
  assert.equal(status.cleanupRequired, false);
});

test('remote file and property changes are detected from repos-status', () => {
  for (const attributes of ['item="modified" props="none"', 'item="none" props="modified"', 'item="added" props="none"', 'item="deleted" props="none"']) {
    assert.equal(parseSvnStatus('<status><target><entry><wc-status item="normal"/><repos-status ' + attributes + '/></entry></target></status>').available, true);
  }
  assert.deepEqual(parseSvnStatus('<status><target><entry path="changed.csv"><wc-status item="normal"/><repos-status item="modified" props="none"/></entry></target></status>').changes, ['changed.csv']);
});

test('working-copy locks and interrupted operations request cleanup', () => {
  assert.equal(parseSvnStatus('<status><target><entry><wc-status item="normal" wc-locked="true"/></entry></target></status>').cleanupRequired, true);
  const incomplete = parseSvnStatus('<status><target><entry><wc-status item="incomplete"/></entry></target></status>');
  assert.equal(incomplete.cleanupRequired, false);
  assert.equal(incomplete.incomplete, true);
  for (const message of ['svn: E155004: Working copy locked', 'svn: E155037: Previous operation has not finished; run cleanup', 'svn: E155009: Failed to run the WC DB work queue']) assert.equal(needsSvnCleanup(message), true);
  assert.equal(needsSvnCleanup('svn: E170013: Unable to connect to a repository'), false);
  assert.equal(needsSvnCleanup('svn: E155011: File is out of date'), false);
});

test('malformed or missing SVN output cannot be reported as current', () => {
  for (const value of ['', 'not xml', '<status><target>', '<info/>']) assert.throws(() => parseSvnStatus(value));
});
