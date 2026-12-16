const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.PACKAGEHUB_PRESETS_FILE = path.join(__dirname, 'fixtures/private-presets.json');
const { configureLauncher, currentGameExecutable, officialLauncherVersion, disableAdvance, replaceIniValue, readLauncherConfig } = require('../electron/launcher-config.cjs');
const { serverPresets, validateServer } = require('../electron/server-presets.cjs');

test('updates launcher and DNS files, retains original config, and disables advance mode', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'packagehub-launcher-'));
  try {
    const launcherExe = path.join(root, 'Launcher', 'Launcher.exe');
    const gameExe = path.join(root, 'Shipping', 'WindowsNoEditor', 'Calabiyau.exe');
    const officialExe = path.join(root, 'Official', 'Calabiyau.exe');
    const savedRoot = path.join(root, 'Local');
    for (const file of [launcherExe, gameExe, officialExe]) fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(launcherExe, '');
    fs.writeFileSync(gameExe, '');
    fs.writeFileSync(officialExe, '');
    const config = path.join(path.dirname(launcherExe), 'config.ini');
    const original = '[Game]\r\nCurrentGameVersion=1.0.0.0\r\nGamePath=D:/Old\r\n';
    fs.writeFileSync(config, original);
    const dns = path.join(savedRoot, 'Calabiyau', 'Saved', 'DnsConfig.ini');
    fs.mkdirSync(path.dirname(dns), { recursive: true });
    fs.writeFileSync(dns, '[DirSetting]\r\nDirServerVersion=1.2.3.4\r\nDirServer=old:10001\r\n');
    assert.deepEqual(readLauncherConfig({ launcherExe, region: 'cn', savedRoot }), {
      launcherVersion: '1.0.0.0', gamePath: 'D:/Old', currentGameInstalled: false, dirServer: 'old:10001', dirVersion: '1.2.3.4',
    });
    const result = configureLauncher({ launcherExe, gameExe, region: 'cn', dirServer: '192.0.2.10:11001', dirVersion: '0.0.0.0', launcherVersion: '1.19.1.7', savedRoot });
    assert.match(fs.readFileSync(config, 'utf8'), /CurrentGameVersion=1\.19\.1\.7/);
    assert.match(fs.readFileSync(config, 'utf8'), /GamePath=.*\/Shipping\/WindowsNoEditor/);
    assert.equal(fs.readFileSync(result.backup, 'utf8'), original);
    assert.equal(officialLauncherVersion(launcherExe, path.dirname(officialExe)), '');
    assert.match(fs.readFileSync(result.dns, 'utf8'), /DirServerVersion=0\.0\.0\.0/);
    assert.equal(fs.readFileSync(result.dns, 'utf8'), '[DirSetting]\r\nDirServerVersion=0.0.0.0\r\nDirServer=192.0.2.10:11001\r\n');
    assert.match(fs.readFileSync(`${dns}.packagehub.bak`, 'utf8'), /DirServer=old:10001/);
    configureLauncher({ launcherExe, gameExe, region: 'cn', dirServer: '192.0.2.12:20013', dirVersion: '1.6.0.5870', savedRoot });
    assert.match(fs.readFileSync(dns, 'utf8'), /DirServerVersion=1\.6\.0\.5870\r\nDirServer=192\.0\.2\.12:20013/);
    const currentDns = fs.readFileSync(dns, 'utf8');
    configureLauncher({ launcherExe, gameExe: officialExe, region: 'cn', launcherVersion: '1.19.1.7', preserveDns: true, savedRoot });
    assert.equal(fs.readFileSync(dns, 'utf8'), currentDns);
    assert.match(fs.readFileSync(config, 'utf8'), /GamePath=.*\/Official/);
    assert.deepEqual(disableAdvance('cn', savedRoot).changed, true);
    assert.equal(fs.existsSync(result.dns), false);
    assert.equal(fs.existsSync(`${result.dns}.off`), true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('restores the original official version after switching a launcher to an SVN build', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'packagehub-official-version-'));
  try {
    const launcherExe = path.join(root, 'Launcher', 'Calabiyau.exe');
    const official = path.join(root, 'Launcher', 'Game');
    fs.mkdirSync(official, { recursive: true });
    fs.writeFileSync(launcherExe, '');
    fs.writeFileSync(path.join(official, 'Calabiyau.exe'), '');
    const config = path.join(path.dirname(launcherExe), 'config.ini');
    fs.writeFileSync(config, `[Game]\r\nCurrentGameVersion=9.9.9.99\r\nGamePath=${path.join(root, 'SVN')}\r\n`);
    fs.writeFileSync(`${config}.packagehub.bak`, `[Game]\r\nCurrentGameVersion=1.19.1.7\r\nGamePath=${official}\r\n`);
    assert.equal(officialLauncherVersion(launcherExe, official), '1.19.1.7');
    assert.equal(officialLauncherVersion(launcherExe, path.join(root, 'Other')), '');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('prefers the newly downloaded official version while the launcher points to the official package', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'packagehub-refreshed-official-version-'));
  try {
    const launcherExe = path.join(root, 'Launcher', 'Calabiyau.exe');
    const official = path.join(root, 'Launcher', 'Game');
    fs.mkdirSync(official, { recursive: true });
    fs.writeFileSync(launcherExe, '');
    fs.writeFileSync(path.join(official, 'Calabiyau.exe'), '');
    const config = path.join(path.dirname(launcherExe), 'config.ini');
    fs.writeFileSync(config, `[Game]\r\nCurrentGameVersion=1.19.3.11\r\nGamePath=${official}\r\n`);
    fs.writeFileSync(`${config}.packagehub.bak`, `[Game]\r\nCurrentGameVersion=1.19.1.7\r\nGamePath=${official}\r\n`);
    assert.equal(officialLauncherVersion(launcherExe, official), '1.19.3.11');
    assert.equal(officialLauncherVersion(launcherExe, official, false), '1.19.3.11');
    configureLauncher({ launcherExe, gameExe: path.join(official, 'Calabiyau.exe'), region: 'cn', launcherVersion: '9.9.9.99', preserveDns: true, savedRoot: path.join(root, 'Local') });
    assert.equal(officialLauncherVersion(launcherExe, official, false), '');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('current package mode keeps launcher INI intact and validates the selected game', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'packagehub-current-launcher-'));
  try {
    const launcherExe = path.join(root, 'Launcher', 'Launcher.exe');
    const gameExe = path.join(root, 'Game', 'Calabiyau.exe');
    const savedRoot = path.join(root, 'Local');
    fs.mkdirSync(path.dirname(launcherExe), { recursive: true });
    fs.mkdirSync(path.dirname(gameExe), { recursive: true });
    fs.writeFileSync(launcherExe, '');
    fs.writeFileSync(gameExe, '');
    const config = path.join(path.dirname(launcherExe), 'config.ini');
    const original = `[General]\r\nGamePath=${path.dirname(gameExe)}\r\nCurrentGameVersion=1.2.3.4\r\n`;
    fs.writeFileSync(config, original);
    assert.equal(currentGameExecutable({ launcherExe, region: 'cn' }), gameExe);
    assert.equal(readLauncherConfig({ launcherExe, region: 'cn', savedRoot }).currentGameInstalled, true);
    configureLauncher({ launcherExe, gameExe, region: 'cn', preserveGame: true, preserveDns: true, savedRoot });
    assert.equal(fs.readFileSync(config, 'utf8'), original);
    assert.equal(fs.existsSync(`${config}.packagehub.bak`), false);
    assert.throws(() => currentGameExecutable({ launcherExe, region: 'overseas' }), /地区|Strinova/);
    fs.unlinkSync(gameExe);
    assert.throws(() => currentGameExecutable({ launcherExe, region: 'cn' }), /不存在|未找到/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('rejects missing or duplicate INI fields', () => {
  assert.throws(() => replaceIniValue('Other=1', 'GamePath', 'x'), /不存在/);
  assert.throws(() => replaceIniValue('GamePath=a\nGamePath=b', 'GamePath', 'x'), /重复/);
});

test('reads active DNS address when comments contain examples', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'packagehub-dns-comments-'));
  try {
    const launcherExe = path.join(root, 'Launcher', 'Launcher.exe');
    const savedRoot = path.join(root, 'Local');
    const dns = path.join(savedRoot, 'Calabiyau', 'Saved', 'DnsConfig.ini');
    fs.mkdirSync(path.dirname(launcherExe), { recursive: true });
    fs.mkdirSync(path.dirname(dns), { recursive: true });
    fs.writeFileSync(launcherExe, '');
    fs.writeFileSync(path.join(path.dirname(launcherExe), 'config.ini'), '[Game]\nCurrentGameVersion=1.0.0.0\nGamePath=C:/Game\n');
    fs.writeFileSync(dns, '# DirServer=old.example:10001\n[DirSetting]\nDirServerVersion=0.0.0.0\nDirServer=active.example:10002\n');
    assert.equal(readLauncherConfig({ launcherExe, region: 'cn', savedRoot }).dirServer, 'active.example:10002');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('reactivates reference switcher DNS file after disabling', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'packagehub-dns-off-'));
  try {
    const launcherExe = path.join(root, 'Launcher', 'Launcher.exe');
    const gameExe = path.join(root, 'Game', 'Calabiyau.exe');
    const savedRoot = path.join(root, 'Local');
    const dns = path.join(savedRoot, 'Calabiyau', 'Saved', 'DnsConfig.ini');
    for (const file of [launcherExe, gameExe, dns]) fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(launcherExe, '');
    fs.writeFileSync(gameExe, '');
    fs.writeFileSync(path.join(path.dirname(launcherExe), 'config.ini'), '[Game]\nCurrentGameVersion=1.0.0.0\nGamePath=C:/Game\n');
    fs.writeFileSync(dns + '.off', '[DirSetting]\nDirServerVersion=0.0.0.0\nDirServer=old.example:10001\n');
    configureLauncher({ launcherExe, gameExe, region: 'cn', dirServer: 'new.example:10002', dirVersion: '0.0.0.0', savedRoot });
    assert.equal(fs.existsSync(dns + '.off'), false);
    assert.match(fs.readFileSync(dns, 'utf8'), /DirServer=new\.example:10002/);
    disableAdvance('cn', savedRoot);
    assert.equal(fs.existsSync(dns), false);
    assert.equal(fs.existsSync(dns + '.off'), true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('switching back to a regular package disables DNS and a later preset restores it', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'packagehub-switch-back-'));
  try {
    const launcherExe = path.join(root, 'Launcher', 'Launcher.exe');
    const gameExe = path.join(root, 'Game', 'Calabiyau.exe');
    const savedRoot = path.join(root, 'Local');
    const dns = path.join(savedRoot, 'Calabiyau', 'Saved', 'DnsConfig.ini');
    fs.mkdirSync(path.dirname(launcherExe), { recursive: true });
    fs.mkdirSync(path.dirname(gameExe), { recursive: true });
    fs.writeFileSync(launcherExe, '');
    fs.writeFileSync(gameExe, '');
    fs.writeFileSync(path.join(path.dirname(launcherExe), 'config.ini'), '[Game]\nCurrentGameVersion=1.0.0.0\nGamePath=C:/Old\n');
    fs.mkdirSync(path.dirname(dns), { recursive: true });
    fs.writeFileSync(dns, '[DirSetting]\nDirServer=old.example:10001\n');
    configureLauncher({ launcherExe, gameExe, region: 'cn', dirServer: '', disableDns: true, savedRoot });
    assert.equal(fs.existsSync(dns), false);
    assert.equal(fs.existsSync(dns + '.off'), true);
    configureLauncher({ launcherExe, gameExe, region: 'cn', dirServer: 'new.example:10002', dirVersion: '0.0.0.0', savedRoot });
    assert.equal(fs.existsSync(dns), true);
    assert.equal(fs.existsSync(dns + '.off'), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('loads example server presets and validates custom addresses', () => {
  assert.deepEqual(serverPresets.map((item) => item.address), [
    '192.0.2.10:11001', '192.0.2.11:11001',
  ]);
  assert.equal(validateServer('example.com:11001'), 'example.com:11001');
  assert.throws(() => validateServer('example.com:0'), /端口/);
  assert.throws(() => validateServer('example.com:65536'), /端口/);
});
