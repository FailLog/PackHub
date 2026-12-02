const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { isProcessRunning, stopProcessTree } = require('../electron/process-control.cjs');

test('closes a launched process and its child on Windows', { skip: process.platform !== 'win32', timeout: 30000 }, async () => {
  const parentCode = `const { spawn } = require('node:child_process'); const child = spawn(process.execPath, ['-e', ${JSON.stringify('setInterval(() => {}, 1000)')}], { stdio: 'ignore', windowsHide: true }); console.log(child.pid); setInterval(() => {}, 1000);`;
  const parent = spawn(process.execPath, ['-e', parentCode], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const childPid = await new Promise((resolve, reject) => {
    parent.stdout.once('data', (chunk) => resolve(Number(String(chunk).trim())));
    parent.once('error', reject);
  });
  try {
    assert.ok(Number.isInteger(childPid) && childPid > 0);
    assert.equal(await isProcessRunning(parent.pid), true);
    assert.equal(await isProcessRunning(childPid), true);
    assert.equal((await stopProcessTree(parent.pid)).stopped, true);
    assert.equal(await isProcessRunning(parent.pid), false);
    assert.equal(await isProcessRunning(childPid), false);
  } finally {
    if (await isProcessRunning(parent.pid)) { try { process.kill(parent.pid, 'SIGKILL'); } catch {} }
    if (await isProcessRunning(childPid)) { try { process.kill(childPid, 'SIGKILL'); } catch {} }
    parent.stdout.destroy();
  }
});
