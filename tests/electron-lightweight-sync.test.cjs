const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { promisify } = require('node:util');
const { createPackage } = require('@electron/asar');

test('Electron replaces external ASAR files as physical files', { timeout: 20000 }, async () => {
  const root = await fs.mkdtemp(path.join(__dirname, '.tmp-electron-asar-'));
  try {
    const contents = path.join(root, 'contents');
    const archive = path.join(root, 'app.asar');
    const download = path.join(root, 'download.part');
    const runner = path.join(root, 'runner');
    const resultFile = path.join(root, 'result.txt');
    await fs.mkdir(contents);
    await fs.mkdir(runner);
    await fs.writeFile(path.join(contents, 'package.json'), '{"version":"1.0.0"}');
    await createPackage(contents, archive);
    await fs.copyFile(archive, download);
    const svn = process.env.SVN_EXE || 'C:\\Program Files\\TortoiseSVN\\bin\\svn.exe';
    const repository = path.join(root, 'repository');
    const source = path.join(root, 'source');
    await fs.mkdir(source);
    await fs.copyFile(archive, path.join(source, 'app.asar'));
    execFileSync(path.join(path.dirname(svn), 'svnadmin.exe'), ['create', repository], { windowsHide: true });
    const url = `${pathToFileURL(repository).href}/trunk`;
    execFileSync(svn, ['import', source, url, '-m', 'initial', '--non-interactive'], { windowsHide: true });
    await fs.mkdir(path.join(root, '.WindowsNoEditorSync'));
    await fs.writeFile(path.join(root, '.WindowsNoEditorSync', 'state.json'), JSON.stringify({ url, lastSyncedRevision: 1, files: { 'app.asar': { revision: 1, size: (await fs.stat(archive)).size } } }));
    await fs.writeFile(path.join(runner, 'package.json'), JSON.stringify({ name: 'asar-probe', version: '1.0.0', main: 'main.cjs' }));
    await fs.writeFile(path.join(runner, 'main.cjs'), `
      const { replaceDownloadedFile, checkLightweightUpdates } = require(${JSON.stringify(path.resolve(__dirname, '../electron/lightweight-sync.cjs'))});
      const { app } = require('electron');
      app.whenReady().then(async () => {
        const status = await checkLightweightUpdates({ svnPath: ${JSON.stringify(svn)}, url: ${JSON.stringify(url)}, folder: ${JSON.stringify(root)} });
        await replaceDownloadedFile(${JSON.stringify(download)}, ${JSON.stringify(archive)}, { delay: async () => {} });
        if (status.available) throw new Error('Unchanged ASAR must not trigger an update');
      })
        .then(() => require('node:fs').writeFileSync(${JSON.stringify(resultFile)}, 'physical ASAR replacement passed'))
        .catch(error => { require('node:fs').writeFileSync(${JSON.stringify(resultFile)}, error.stack); process.exitCode = 1; })
        .finally(() => app.quit());
    `);
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const { exitCode } = await promisify(execFile)(require('electron'), ['--no-sandbox', runner], { env, windowsHide: true, timeout: 15000 }).then(() => ({ exitCode: 0 }), (error) => ({ exitCode: error.code }));
    const result = await fs.readFile(resultFile, 'utf8').catch(() => '');
    assert.equal(exitCode, 0, result);
    assert.match(result, /physical ASAR replacement passed/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
