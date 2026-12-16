const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resourceRole, resourceFiles, patchDsagent, configureDsagent } = require('../electron/private-server.cjs');

test('private server resource matching excludes unrelated and overseas entries', () => {
  assert.equal(resourceRole({ kind: 'resource', category: '主干', name: '主干 外围服', resourceType: 'other' }, '主干'), 'outer');
  assert.equal(resourceRole({ kind: 'resource', category: '主干', name: '主干 战斗服', resourceType: 'server' }, '主干'), 'battle');
  assert.equal(resourceRole({ kind: 'resource', category: '主干', name: '主干 战斗服', resourceType: 'server', region: 'overseas' }, '主干'), '');
});

test('patches the Windows path and preserves unrelated bytes and line endings', () => {
  const original = Buffer.from('--\xff\r\nif platform == "windows" then\r\n    set_env("HIVE_DS_PATH", "C:\\\\old\\\\PMServer.exe)\r\nelse\r\n    set_env("HIVE_DS_PATH", "/linux/PMServer.sh")\r\nend\r\n', 'latin1');
  const result = patchDsagent(original, 'E:\\Server\\WindowsServer\\PMServer.exe');
  assert.match(result.toString('latin1'), /set_env\("HIVE_DS_PATH", "E:\\\\Server\\\\WindowsServer\\\\PMServer.exe"\)/);
  assert.ok(result.includes(Buffer.from('--\xff\r\n', 'latin1')));
  assert.match(result.toString('latin1'), /"\/linux\/PMServer.sh"/);
});

test('validates local files and keeps a single backup when configuring', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'private-server-'));
  try {
    const outer = path.join(root, 'outer');
    const battle = path.join(root, 'battle');
    const config = path.join(outer, 'bin', 'conf_publish', 'dsagent.conf');
    fs.mkdirSync(path.join(outer, '.svn'), { recursive: true });
    fs.mkdirSync(path.join(battle, '.svn'), { recursive: true });
    fs.mkdirSync(path.dirname(config), { recursive: true });
    fs.mkdirSync(path.join(battle, 'WindowsServer'), { recursive: true });
    fs.writeFileSync(path.join(outer, 'bin', 'start.bat'), '');
    fs.writeFileSync(path.join(battle, 'WindowsServer', 'PMServer.exe'), '');
    fs.writeFileSync(config, 'if platform == "windows" then\n  set_env("HIVE_DS_PATH", "old")\nend\n');
    const files = resourceFiles({ name: '外围服', folder: outer }, { name: '战斗服', folder: battle });
    assert.equal(configureDsagent(files.config, files.executable), true);
    assert.equal(configureDsagent(files.config, files.executable), false);
    assert.match(fs.readFileSync(config, 'utf8'), /WindowsServer\\\\PMServer.exe/);
    assert.match(fs.readFileSync(`${config}.packagehub.bak`, 'utf8'), /"old"/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
