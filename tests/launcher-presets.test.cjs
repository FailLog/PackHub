const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.PACKAGEHUB_PRESETS_FILE = path.join(__dirname, 'fixtures/private-presets.json');
const { addLauncherPresets, launcherPresets, resolveOfficialGamePath } = require('../electron/launcher-presets.cjs');

test('launcher paths are seeded once without changing an existing configuration', () => {
  assert.deepEqual(launcherPresets.map((item) => item.launcherExe), [
    'D:/Example/CalabiYau/CalabiYau.exe',
    'D:/Example/Strinova/Strinova.exe',
    'D:/Example/Preview/CalabiYau.exe',
  ]);
  assert.deepEqual(launcherPresets.map((item) => item.officialGamePath), [
    'D:/Example/CalabiYau/Game',
    'D:/Example/Strinova/Game',
    'D:/Example/Preview/Game',
  ]);
  const existing = { id: 'saved', name: '我的国服', launcherExe: launcherPresets[0].launcherExe, packageId: 'package-1', dirServer: 'saved.example:1234' };
  const data = { launchers: [existing] };
  let nextId = 0;
  assert.equal(addLauncherPresets(data, () => String(++nextId)), true);
  assert.equal(data.launchers.length, 3);
  assert.strictEqual(data.launchers[0], existing);
  assert.deepEqual(data.launchers.slice(1).map((item) => item.name), ['海外', '体验服']);
  assert.ok(data.launchers.slice(1).every((item) => item.pathOnly && !item.packageId));
  assert.ok(data.launchers.every((item) => item.officialGamePath));
  data.launchers.pop();
  assert.equal(addLauncherPresets(data, () => String(++nextId)), false);
  assert.equal(data.launchers.length, 2);
});

test('existing path presets gain official paths without restoring removed cards', () => {
  const data = { launcherPresetVersion: 1, launchers: [{ id: 'cn', launcherExe: launcherPresets[0].launcherExe, packageId: '', pathOnly: true }, { id: 'overseas', launcherExe: launcherPresets[1].launcherExe, officialGamePath: 'E:/old/external/path', packageId: '', pathOnly: true }] };
  assert.equal(addLauncherPresets(data, () => { throw new Error('must not add cards'); }, (profile) => launcherPresets.find((item) => item.launcherExe === profile.launcherExe).officialGamePath), true);
  assert.equal(data.launcherPresetVersion, 4);
  assert.equal(data.launchers.length, 2);
  assert.equal(data.launchers[0].officialGamePath, launcherPresets[0].officialGamePath);
  assert.equal(data.launchers[1].officialGamePath, launcherPresets[1].officialGamePath);
});

test('falls back to a launchers configured game when the old default is absent', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'packagehub-preset-'));
  try {
    const launcherExe = path.join(root, 'Launcher', 'Strinova.exe');
    const gamePath = path.join(root, 'Game');
    fs.mkdirSync(path.dirname(launcherExe), { recursive: true });
    fs.mkdirSync(gamePath);
    fs.writeFileSync(launcherExe, '');
    fs.writeFileSync(path.join(gamePath, 'Strinova.exe'), '');
    fs.writeFileSync(path.join(path.dirname(launcherExe), 'config.ini'), `[Game]\nGamePath=${gamePath}\nCurrentGameVersion=1.0.0.0\n`);
    const profile = { launcherExe, region: 'overseas', officialGamePath: path.join(root, 'Missing') };
    assert.equal(resolveOfficialGamePath(profile), gamePath);
    assert.equal(resolveOfficialGamePath({ ...profile, officialGamePath: gamePath }), gamePath);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('migrates only unselected presets with missing official games', () => {
  const original = launcherPresets[0].officialGamePath;
  const current = 'E:/Available/WindowsNoEditor';
  const data = { launcherPresetVersion: 3, launchers: [
    { id: 'selected', launcherExe: launcherPresets[0].launcherExe, packageId: 'custom', officialGamePath: original },
    { id: 'official', launcherExe: launcherPresets[1].launcherExe, packageId: '', pathOnly: true, officialGamePath: launcherPresets[1].officialGamePath },
  ] };
  assert.equal(addLauncherPresets(data, () => 'new', (profile) => profile.id === 'official' ? current : profile.officialGamePath), true);
  assert.equal(data.launchers[0].officialGamePath, original);
  assert.equal(data.launchers[1].officialGamePath, current);
  assert.equal(data.launcherPresetVersion, 4);
});
