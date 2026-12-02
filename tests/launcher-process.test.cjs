const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const { startLauncher } = require('../electron/launcher-process.cjs');

function child(event, error) {
  const process = new EventEmitter();
  process.pid = 1234;
  process.unref = () => { process.unrefed = true; };
  queueMicrotask(() => process.emit(event, error));
  return process;
}

test('starts an ordinary launcher directly from its own directory', async () => {
  const launcher = path.join('D:\\', 'Apps', 'Launcher.exe');
  let options;
  let opened = false;
  const result = await startLauncher(launcher, {
    spawnProcess: (_file, _args, value) => { options = value; return child('spawn'); },
    openPath: async () => { opened = true; return ''; },
  });
  assert.equal(options.cwd, path.dirname(launcher));
  assert.deepEqual(result, { pid: 1234 });
  assert.equal(opened, false);
});

test('falls back to the Windows shell when the local EXE requires elevation', async () => {
  const launcher = 'D:\\Apps\\Launcher.exe';
  let opened = '';
  const result = await startLauncher(launcher, {
    spawnProcess: () => child('error', Object.assign(new Error('spawn EACCES'), { code: 'EACCES' })),
    openPath: async (file) => { opened = file; return ''; },
  });
  assert.equal(opened, launcher);
  assert.deepEqual(result, { requested: true });
});

test('reports a shell launch failure without claiming the launcher opened', async () => {
  await assert.rejects(startLauncher('D:\\Apps\\Launcher.exe', {
    spawnProcess: () => child('error', Object.assign(new Error('spawn EACCES'), { code: 'EACCES' })),
    openPath: async () => '操作已被用户取消',
  }), /操作已被用户取消/);
});
