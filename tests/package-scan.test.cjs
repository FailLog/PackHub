const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
process.env.PACKAGEHUB_PRESETS_FILE = path.join(__dirname, 'fixtures/private-presets.json');
const { scanWorkingCopies, scanLocalWorkingCopies, detectGameExecutable } = require('../electron/package-scan.cjs');

test('detects a game executable only when the choice is clear', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'package-exe-'));
  try {
    await fs.mkdir(path.join(root, 'WindowsNoEditor'));
    await fs.writeFile(path.join(root, 'WindowsNoEditor', 'Calabiyau.exe'), '');
    await fs.writeFile(path.join(root, 'Updater.exe'), '');
    assert.equal(await detectGameExecutable(root), path.join('WindowsNoEditor', 'Calabiyau.exe'));
    await fs.writeFile(path.join(root, 'WindowsNoEditor', 'Strinova.exe'), '');
    assert.equal(await detectGameExecutable(root), '');
    await fs.rm(path.join(root, 'WindowsNoEditor'), { recursive: true });
    await fs.writeFile(path.join(root, 'Client.exe'), '');
    assert.equal(await detectGameExecutable(root), 'Client.exe');
    await fs.writeFile(path.join(root, 'Other.exe'), '');
    assert.equal(await detectGameExecutable(root), '');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
const { builtInPresets, normalizeSvnUrl, packageFromSvnUrl } = require('../electron/package-catalog.cjs');

test('reports the current directory before waiting for SVN identification', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'package-progress-'));
  try {
    await fs.mkdir(path.join(root, '.svn'));
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    const progress = [];
    const scan = scanWorkingCopies(root, () => pending, { onProgress: (value) => progress.push(value) });
    await new Promise((resolve) => setTimeout(resolve, 100));
    try { assert.ok(progress.some((value) => value.scanned === 1 && value.current === root)); }
    finally { release(''); await scan; }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('finds local SVN working copies and suggested executables', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'package-scan-'));
  try {
    const trunk = path.join(root, 'Trunk');
    const branch = path.join(root, 'Group', 'Branch');
    await fs.mkdir(path.join(trunk, '.svn'), { recursive: true });
    await fs.mkdir(path.join(trunk, 'Binaries'), { recursive: true });
    await fs.writeFile(path.join(trunk, 'Binaries', 'Client.exe'), '');
    await fs.mkdir(path.join(branch, '.svn'), { recursive: true });
    await fs.mkdir(path.join(root, 'Other'), { recursive: true });
    const result = await scanWorkingCopies(root);
    assert.equal(result.limited, false);
    assert.equal(result.found.length, 2);
    assert.deepEqual(result.found.map((item) => item.category), ['', '']);
    assert.equal(result.found.find((item) => item.name === 'Trunk').executable, path.join('Binaries', 'Client.exe'));
    assert.equal(result.found.find((item) => item.name === 'Branch').executable, '');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('derives package branch names from SVN paths, independent of local folder names', () => {
  const presets = builtInPresets();
  for (const [part, category] of [['Trunk', '主干'], ['Dist', '发布'], ['PreDist', '预发布'], ['PreDistExp', '体验服']]) {
    const url = part === 'Trunk'
      ? `https://svn.example.com/D1Build/Trunk/BuildVersion/Development`
      : `https://svn.example.com/D1Build/Branches/BuildVersion/${part}/Development`;
    assert.deepEqual(packageFromSvnUrl(url, presets), { name: `${category} Dev`, category, region: 'cn', executable: '' });
  }
  assert.equal(packageFromSvnUrl('https://svn.example.com/other/Dist/Development', presets), null);
  assert.equal(packageFromSvnUrl('https://svn.example.com/D1Build/Branches/BuildVersion/Unknown/Development', presets), null);
  assert.equal(packageFromSvnUrl('https://svn.example.com/D1Build/Trunk/BuildVersion/Test/WindowsNoEditor', presets), null);
  assert.equal(packageFromSvnUrl(presets[0].url, presets).name, presets[0].name);
  assert.equal(packageFromSvnUrl(presets[1].url, presets).name, presets[1].name);
  assert.deepEqual(packageFromSvnUrl('file:///tmp/repository/trunk', [{ name: '自定义包', category: '自定义', url: 'file:///tmp/repository/trunk/' }]), { name: '自定义包', category: '自定义', region: 'cn', executable: '' });
  const overseas = presets.find((item) => item.region === 'overseas');
  assert.equal(packageFromSvnUrl(overseas.url, presets).region, 'overseas');
  assert.equal(packageFromSvnUrl('https://svn.example.com/D1Build/Branches/BuildVersion/Dist/Shipping_I18N', []).region, 'overseas');
  assert.equal(packageFromSvnUrl('https://svn.example.com/D1Build/Branches/BuildVersion/Dist/Shipping_I18N', [{ name: '发布 Shipping', category: '发布', region: 'cn', url: 'https://svn.example.com/D1Build/Branches/BuildVersion/Dist/Shipping_I18N' }]).region, 'overseas');
});

test('finds synced packages without .svn and reads their source URL', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'package-sync-'));
  try {
    const folder = path.join(root, 'arbitrary-local-name');
    const url = builtInPresets()[0].url;
    await fs.mkdir(path.join(folder, '.WindowsNoEditorSync'), { recursive: true });
    await fs.mkdir(path.join(folder, 'WindowsNoEditor'), { recursive: true });
    await fs.writeFile(path.join(folder, '.WindowsNoEditorSync', 'state.json'), JSON.stringify({ url, lastSyncedRevision: 1201 }));
    await fs.writeFile(path.join(folder, 'WindowsNoEditor', 'Calabiyau.exe'), '');
    const result = await scanWorkingCopies(root, async (_folder, sourceUrl) => packageFromSvnUrl(sourceUrl, builtInPresets()) ? sourceUrl : '');
    assert.equal(result.found.length, 1);
    assert.equal(result.found[0].sourceType, 'sync');
    assert.equal(result.found[0].url, url);
    assert.equal(result.found[0].executable, path.join('WindowsNoEditor', 'Calabiyau.exe'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('catalog contains all client build presets including overseas builds', () => {
  const presets = builtInPresets();
  const cn = presets.filter((item) => item.region === 'cn');
  const overseas = presets.filter((item) => item.region === 'overseas');
  assert.equal(cn.length, 3);
  assert.equal(overseas.length, 2);
  assert.equal(new Set(cn.map((item) => item.url)).size, 3);
  assert.equal(cn.every((item) => item.url.includes('/BuildVersion/') && item.executable.endsWith('Calabiyau.exe')), true);
  assert.equal(new Set(overseas.map((item) => item.url)).size, 2);
  assert.equal(overseas.every((item) => !item.pending && item.url.includes('/BuildVersion/') && item.url.includes('_I18N') && item.executable.endsWith('Strinova.exe')), true);
  assert.equal(normalizeSvnUrl('http://example.com/build/'), 'http://example.com/build');
  assert.equal(normalizeSvnUrl('file:///C:/Users/WEI%7E1.SHE/repository/trunk'), normalizeSvnUrl('file:///C:/Users/WEI~1.SHE/repository/trunk'));
});

test('combines working copies from local drives without duplicates', async () => {
  const first = await fs.mkdtemp(path.join(os.tmpdir(), 'package-drive-a-'));
  const second = await fs.mkdtemp(path.join(os.tmpdir(), 'package-drive-b-'));
  try {
    await fs.mkdir(path.join(first, 'Trunk', '.svn'), { recursive: true });
    await fs.mkdir(path.join(second, 'Projects', 'Games', 'Client', 'Builds', 'Windows', 'Release', '.svn'), { recursive: true });
    const result = await scanLocalWorkingCopies([first, second, first]);
    assert.equal(result.roots.length, 2);
    assert.equal(result.found.length, 2);
    assert.equal(result.limited, false);
  } finally {
    await fs.rm(first, { recursive: true, force: true });
    await fs.rm(second, { recursive: true, force: true });
  }
});

test('filters unrelated SVN working copies before searching their executables', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'package-filter-'));
  try {
    await fs.mkdir(path.join(root, 'Client', '.svn'), { recursive: true });
    await fs.mkdir(path.join(root, 'Tools', '.svn'), { recursive: true });
    const result = await scanWorkingCopies(root, async (folder) => path.basename(folder) === 'Client' ? builtInPresets()[0].url : '');
    assert.deepEqual(result.found.map((item) => item.name), ['Client']);
    assert.equal(result.found[0].url, builtInPresets()[0].url);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('finds working copies beyond the former depth limit and inside another working copy', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'package-deep-scan-'));
  try {
    const outer = path.join(root, 'Outer');
    const deep = path.join(outer, ...Array.from({ length: 12 }, (_, index) => `Level${index}`), 'Client');
    await fs.mkdir(path.join(outer, '.svn'), { recursive: true });
    await fs.mkdir(path.join(deep, '.svn'), { recursive: true });
    const result = await scanWorkingCopies(root);
    assert.deepEqual(new Set(result.found.map((item) => item.folder)), new Set([outer, deep]));
    assert.equal(result.limited, false);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('reports canceled scans as incomplete', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'package-cancel-scan-'));
  try {
    const controller = new AbortController();
    await fs.mkdir(path.join(root, 'Client', '.svn'), { recursive: true });
    const result = await scanWorkingCopies(root, undefined, { signal: controller.signal, onProgress: () => controller.abort() });
    assert.equal(result.canceled, true);
    assert.equal(result.limited, true);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('does not truncate scan results after 100 matching working copies', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'package-many-scan-'));
  try {
    await Promise.all(Array.from({ length: 105 }, (_, index) => fs.mkdir(path.join(root, `Client${index}`, '.svn'), { recursive: true })));
    const result = await scanWorkingCopies(root);
    assert.equal(result.found.length, 105);
    assert.equal(result.limited, false);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
