const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

test('truncated SVN XML is reported as a stable metadata error', { skip: process.platform !== 'win32' }, async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'svn-metadata-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const fakeSvn = path.join(folder, 'fake-svn.ps1');
  await fs.writeFile(fakeSvn, "Write-Output '<info><entry>'; exit 1\n");
  const script = path.join(__dirname, '..', 'electron', 'svn-metadata.ps1');
  const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-SvnPath', fakeSvn, '-Folder', folder], { encoding: 'utf8', windowsHide: true });
  assert.equal(JSON.parse(output).error, 'SVN_INFO_UNAVAILABLE');
});
