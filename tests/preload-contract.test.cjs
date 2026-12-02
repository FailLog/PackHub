const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('batch preset checkout is exposed by the real preload bridge', async () => {
  let exposed;
  const calls = [];
  const electron = {
    contextBridge: { exposeInMainWorld: (name, api) => { assert.equal(name, 'packageApp'); exposed = api; } },
    ipcRenderer: { invoke: (...args) => { calls.push(args); return Promise.resolve({ count: 1 }); } },
  };
  const preload = fs.readFileSync(path.resolve(__dirname, '../electron/preload.cjs'), 'utf8');
  vm.runInNewContext(preload, { require: (name) => name === 'electron' ? electron : require(name) });
  assert.equal(typeof exposed.checkoutPresets, 'function');
  const result = await exposed.checkoutPresets(['config'], 'E:\\GMConfig', 'stable');
  assert.equal(result.count, 1);
  assert.deepEqual(calls[0], ['presets:checkout', ['config'], 'E:\\GMConfig', 'stable']);
});
