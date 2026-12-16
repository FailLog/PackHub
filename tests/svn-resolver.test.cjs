const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { resolveSvnPath } = require('../electron/svn-resolver.cjs');

test('finds svn.exe from a custom directory on PATH', () => {
  const expected = path.win32.join('D:\\Tools\\Subversion', 'svn.exe');
  assert.equal(resolveSvnPath({
    env: { PATH: 'C:\\Windows\\System32;D:\\Tools\\Subversion' },
    existsSync: (candidate) => candidate.toLowerCase() === expected.toLowerCase(),
  }), expected);
});

test('finds TortoiseSVN CLI from its registered custom installation directory', () => {
  const expected = 'E:\\Apps\\TortoiseSVN\\bin\\svn.exe';
  assert.equal(resolveSvnPath({
    env: {},
    registryDirectories: ['E:\\Apps\\TortoiseSVN'],
    existsSync: (candidate) => candidate.toLowerCase() === expected.toLowerCase(),
  }), expected);
});

test('prefers a valid explicit SVN_EXE and ignores missing candidates', () => {
  const expected = 'F:\\SVN\\svn.exe';
  assert.equal(resolveSvnPath({
    env: { SVN_EXE: expected, PATH: 'C:\\Windows\\System32' },
    registryDirectories: ['C:\\Missing\\TortoiseSVN'],
    existsSync: (candidate) => candidate === expected,
  }), expected);
  assert.equal(resolveSvnPath({ env: {}, existsSync: () => false }), '');
});
