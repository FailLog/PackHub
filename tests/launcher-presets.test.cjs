const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.PACKAGEHUB_PRESETS_FILE = path.join(__dirname, 'fixtures/private-presets.json');
const { addLauncherPresets, launcherPresets, resolveOfficialGamePath, localLauncherProfile } = require('../electron/launcher-presets.cjs');

test('launcher cards are seeded once and missing machine paths are left for local selection', () => {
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
  assert.equal(data.launchers[0].packageId, 'package-1');
  assert.equal(data.launchers[0].launcherExe, launcherPresets[0].launcherExe);
  assert.equal(localLauncherProfile(data.launchers[0], () => false).launcherExe, '');
  assert.deepEqual(data.launchers.slice(1).map((item) => item.name), ['海外', '体验服']);
  assert.ok(data.launchers.slice(1).every((item) => item.pathOnly && !item.packageId));
  assert.ok(data.launchers.slice(1).every((item) => item.launcherExe === '' && item.officialGamePath === ''));
  data.launchers.pop();
  assert.equal(addLauncherPresets(data, () => String(++nextId)), false);
  assert.equal(data.launchers.length, 2);
});

test('migration clears a saved GamePath-derived official path without restoring cards', () => {
  const data = { launcherPresetVersion: 1, launchers: [{ id: 'cn', launcherExe: launcherPresets[0].launcherExe, packageId: '', pathOnly: true }, { id: 'overseas', launcherExe: launcherPresets[1].launcherExe, officialGamePath: 'E:/old/external/path', packageId: '', pathOnly: true }] };
  assert.equal(addLauncherPresets(data, () => { throw new Error('must not add cards'); }, () => ''), true);
  assert.equal(data.launcherPresetVersion, 5);
  assert.equal(data.launchers.length, 2);
  assert.equal(data.launchers[0].officialGamePath, '');
  assert.equal(data.launchers[1].officialGamePath, '');
});

test('configured GamePath is not an official installation', () => {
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
    assert.equal(resolveOfficialGamePath(profile), '');
    assert.equal(resolveOfficialGamePath({ ...profile, officialGamePath: gamePath }), gamePath);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('finds a moved official installation from the original launcher backup', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'packagehub-original-game-'));
  try {
    const launcherExe = path.join(root, 'Launcher', 'Calabiyau.exe');
    const official = path.join(root, 'Launcher', 'InstalledGame');
    fs.mkdirSync(official, { recursive: true });
    fs.writeFileSync(launcherExe, '');
    fs.writeFileSync(path.join(official, 'Calabiyau.exe'), '');
    fs.writeFileSync(path.join(path.dirname(launcherExe), 'config.ini.packagehub.bak'), `[Game]\nGamePath=${official}\n`);
    assert.equal(resolveOfficialGamePath({ launcherExe, region: 'cn', officialGamePath: '' }), official);
    const external = path.join(root, 'SVN');
    fs.mkdirSync(external);
    fs.writeFileSync(path.join(external, 'Calabiyau.exe'), '');
    fs.writeFileSync(path.join(path.dirname(launcherExe), 'config.ini.packagehub.bak'), `[Game]\nGamePath=${external}\n`);
    assert.equal(resolveOfficialGamePath({ launcherExe, region: 'cn', officialGamePath: '' }), '');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('migration uses only the verified preset installation path', () => {
  const original = launcherPresets[0].officialGamePath;
  const data = { launcherPresetVersion: 3, launchers: [
    { id: 'selected', launcherExe: launcherPresets[0].launcherExe, packageId: 'custom', officialGamePath: original },
    { id: 'official', launcherExe: launcherPresets[1].launcherExe, packageId: '', pathOnly: true, officialGamePath: '' },
  ] };
  assert.equal(addLauncherPresets(data, () => 'new', (profile) => profile.officialGamePath === original ? original : ''), true);
  assert.equal(data.launchers[0].officialGamePath, original);
  assert.equal(data.launchers[1].officialGamePath, '');
  assert.equal(data.launcherPresetVersion, 5);
});

test('missing preset launcher paths become local choices without deleting the cards', () => {
  const data = { launcherPresetVersion: 5, launchers: launcherPresets.map((preset, index) => ({
    id: String(index), name: preset.name, region: preset.region, launcherExe: preset.launcherExe,
    officialGamePath: preset.officialGamePath, packageId: '', pathOnly: true,
  })) };
  assert.equal(addLauncherPresets(data, () => { throw new Error('must not add cards'); }), false);
  assert.equal(data.launchers.length, launcherPresets.length);
  assert.ok(data.launchers.every((profile, index) => profile.launcherExe === launcherPresets[index].launcherExe));
  assert.ok(data.launchers.every((profile) => localLauncherProfile(profile, () => false).launcherExe === ''));
  assert.equal(data.launcherPresetVersion, 5);
});

test('local view hides a missing launcher but keeps a valid locally selected EXE', () => {
  const profile = { id: 'saved', launcherExe: 'E:/My Launcher/Calabiyau.exe', officialGamePath: 'E:/My Launcher/Game', region: 'cn' };
  assert.deepEqual(localLauncherProfile(profile, () => false), { ...profile, launcherExe: '', officialGamePath: '' });
  assert.strictEqual(localLauncherProfile(profile, () => true), profile);
  assert.equal(profile.launcherExe, 'E:/My Launcher/Calabiyau.exe');
});
