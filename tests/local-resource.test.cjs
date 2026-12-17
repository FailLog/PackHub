const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

test('local config directory can be added without SVN and unrelated tables stay out of GM search', async (t) => {
  const root = fs.mkdtempSync(path.join(__dirname, '.tmp-local-resource-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, 'config');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'Item_道具.xlsm'), 'placeholder');
  const entry = path.resolve(__dirname, '../electron/main.cjs');
  const requireMain = createRequire(entry);
  const handlers = new Map();
  const app = { commandLine: { appendSwitch() {} }, setName() {}, requestSingleInstanceLock: () => true, whenReady: () => new Promise(() => {}),
    getPath: () => root, getVersion: () => '0.2.0', getLoginItemSettings: () => ({}), on() {} };
  const context = vm.createContext({ require: name => name === 'electron' ? { app, ipcMain: { handle: (name, handler) => handlers.set(name, handler) }, Notification: { isSupported: () => false } } : requireMain(name),
    __dirname: path.dirname(entry), process, console, Buffer, URL, AbortController, setTimeout, clearTimeout });
  vm.runInContext(fs.readFileSync(entry, 'utf8'), context);
  vm.runInContext('data = {packages:[],presets:[],accounts:[],launchers:[],pullHistory:{},settings:{autoCheck:false}}; register();', context);
  const call = (name, ...args) => handlers.get(name)({}, ...args);
  const item = await call('package:save', { kind: 'resource', resourceType: 'config', name: '本地配置表', folder });
  assert.equal(item.url, '');
  assert.equal(item.kind, 'resource');
  const publicItem = (await call('load')).packages[0];
  assert.equal(publicItem.sourceType, 'local');
  assert.equal(publicItem.checkedOut, true);
  assert.deepEqual(await call('config-search:tables', item.id), []);
  assert.equal((await call('package:check-updates', 'resource')).checked, 0);
  assert.throws(() => call('package:auto-update', item.id, true), /SVN 工作副本/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'data.json'), 'utf8')).packages[0].url, '');
});
