const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.PACKAGEHUB_PRESETS_FILE = path.join(__dirname, 'fixtures/private-presets.json');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

test('resource SVN checkout, update, persistence and game isolation', { timeout: 45000 }, async () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'packagehub-resource-'));
  const entry = path.resolve(__dirname, '../electron/main.cjs');
  const requireMain = createRequire(entry);
  const handlers = new Map(), timers = new Set();
  const app = { commandLine: { appendSwitch() {} }, setName() {}, requestSingleInstanceLock: () => true, whenReady: () => new Promise(() => {}),
    getPath: () => root, getVersion: () => '0.2.0', getLoginItemSettings: () => ({}), on() {} };
  const context = vm.createContext({ require: name => name === 'electron' ? { app, ipcMain: { handle: (name, handler) => handlers.set(name, handler) }, Notification: { isSupported: () => false } } : requireMain(name),
    __dirname: path.dirname(entry), process, console, Buffer, URL, AbortController,
    setTimeout: (fn, ms) => { const timer = setTimeout(fn, ms); timers.add(timer); return timer; }, clearTimeout,
  });
  const evaluate = code => vm.runInContext(code, context);
  const call = (name, ...args) => handlers.get(name)({}, ...args);
  const svn = process.env.SVN_EXE || 'C:\\Program Files\\TortoiseSVN\\bin\\svn.exe';
  const command = args => execFileSync(svn, args, { windowsHide: true, encoding: 'utf8' });
  try {
    const repo = path.join(root, 'repo'), source = path.join(root, 'source'), target = path.join(root, 'resources');
    fs.mkdirSync(path.join(source, 'Cache'), { recursive: true });
    fs.writeFileSync(path.join(source, 'Cache', 'battle.csv'), 'version,1');
    execFileSync(path.join(path.dirname(svn), 'svnadmin.exe'), ['create', repo], { windowsHide: true });
    const url = `${pathToFileURL(repo).href}/config`;
    command(['import', source, url, '-m', 'initial resources', '--non-interactive']);
    evaluate(fs.readFileSync(entry, 'utf8'));
    evaluate(`data = {packages:[],presets:[],accounts:[],launchers:[],pullHistory:{},settings:{autoCheck:false}}; svnPath = ${JSON.stringify(svn)}; register();`);
    const catalog = requireMain('./package-catalog.cjs').builtInResourcePresets();
    assert.equal(catalog.length, 3);
    assert.equal(catalog.filter(item => item.resourceType === 'server').length, 2);
    assert.ok(catalog.every(item => item.kind === 'resource' && item.executable === ''));
    // Existing names/IDs survive migration; deleting an address stays deleted.
    const existing = { ...catalog[0], id: 'custom-address', name: '自定义名称' };
    fs.writeFileSync(path.join(root, 'data.json'), JSON.stringify({packages:[],presets:[existing],accounts:[],launchers:[],catalogVersion:1}));
    evaluate('data = readData(); saveData();');
    const withMigration = evaluate('data.presets.length');
    assert.ok(withMigration >= 3);
    assert.equal(evaluate('data.presets[0].name'), '自定义名称');
    call('preset:remove', 'custom-address');
    evaluate('data = readData();');
    assert.equal(evaluate('data.presets.length'), withMigration - 1);
    assert.equal(evaluate('data.resourceCatalogVersion'), 2);
    const remaining = evaluate('data.presets.length');
    evaluate("data.resourceCatalogVersion = 1; data.presets = data.presets.filter(item => item.kind !== 'resource' || item.region !== 'overseas'); saveData();");
    evaluate('data = readData();');
    assert.equal(evaluate('data.presets.length'), remaining);
    assert.equal(evaluate("data.presets.some(item => item.id === 'custom-address')"), false);
    assert.equal(evaluate('data.resourceCatalogVersion'), 2);
    const value = { kind: 'resource', resourceType: 'config', name: '配置表', category: '主干', url, folder: target };
    const preset = call('preset:save', value);
    assert.equal(preset.kind, 'resource');
    assert.equal(preset.executable, '');
    assert.throws(() => call('custom:checkout', { ...value, folder: path.join(root, 'quick') }, 'quick'), /资源.*SVN/);
    const started = call('preset:checkout', preset.id, target, 'stable');
    const checkout = await evaluate(`jobs.get(${JSON.stringify(started.id)}).completion`);
    assert.equal(checkout.success, true, checkout.message);
    assert.equal(fs.readFileSync(path.join(target, 'Cache', 'battle.csv'), 'utf8'), 'version,1');
    const item = evaluate('data.packages[0]');
    assert.equal(item.kind, 'resource');
    assert.equal(item.resourceType, 'config');
    assert.equal((await call('package:check-updates', 'resource')).failed, 0);
    assert.equal(evaluate('updateChecks.get(data.packages[0].id).state'), 'current');
    const persisted = JSON.parse(fs.readFileSync(path.join(root, 'data.json'), 'utf8'));
    assert.equal(persisted.packages[0].kind, 'resource');
    assert.equal(evaluate('readData().packages[0].resourceType'), 'config');
    const writer = path.join(root, 'writer');
    command(['checkout', url, writer, '--non-interactive']);
    fs.writeFileSync(path.join(writer, 'Cache', 'battle.csv'), 'version,2');
    command(['commit', writer, '-m', 'updated resources', '--non-interactive']);
    await evaluate('checkPackageUpdate(data.packages[0].id)');
    assert.equal(evaluate('updateChecks.get(data.packages[0].id).state'), 'available');
    await call('svn:update', item.id);
    const updated = await evaluate(`jobs.get(${JSON.stringify(item.id)})?.completion`);
    assert.equal(updated.success, true, updated.message);
    assert.equal(fs.readFileSync(path.join(target, 'Cache', 'battle.csv'), 'utf8'), 'version,2');
    await evaluate('checkPackageUpdate(data.packages[0].id)');
    assert.equal(evaluate('updateChecks.get(data.packages[0].id).state'), 'current');
    await assert.rejects(call('process:launch', item.id), /资源.*启动/);
    evaluate(`data.packages.push({id:'game',folder:${JSON.stringify(target)},autoUpdate:true}); data.packages[0].autoUpdate=true;`);
    assert.throws(() => call('package:reorder', item.id, 'game', false), /包体与资源/);
    assert.throws(() => call('preset:save', { ...preset, kind: 'package' }), /不能更改/);
    const gamePreset = call('preset:save', { name: 'game', url, executable: 'Game.exe', folder: path.join(root, 'game') });
    assert.throws(() => call('presets:checkout', [preset.id, gamePreset.id], root, 'stable'), /分别拉取/);
    call('package:auto-update-all', false, 'resource');
    assert.equal(evaluate(`data.packages.find(item=>item.id==='game').autoUpdate`), true);
    assert.equal(item.autoUpdate, false);
    call('package:auto-update-all', false);
    assert.equal(evaluate(`data.packages.find(item=>item.id==='game').autoUpdate`), false);
    await assert.rejects(call('package:save', { ...value, id: item.id, folder: writer, url: `${url}/wrong` }), /SVN 地址.*不一致/);
    evaluate(`jobs.set(${JSON.stringify(item.id)},{action:'update'});`);
    await assert.rejects(call('package:save', { ...value, id: item.id }), /任务/);
    assert.equal(evaluate('data.packages[0].folder'), target);
    evaluate(`jobs.delete(${JSON.stringify(item.id)})`);
    const recognized = await call('package:save', { kind: 'resource', resourceType: 'config', name: '配置表', category: '主干', folder: writer, id: item.id });
    assert.equal(recognized.url, url);
    assert.equal(call('load').packages.find(entry => entry.id === item.id).sourceType, 'svn');
  } finally {
    for (const timer of timers) clearTimeout(timer);
    // Metadata helpers are real subprocesses; wait for them to finish before
    // removing the temporary repository they read.
    await new Promise(resolve => setTimeout(resolve, 700));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
