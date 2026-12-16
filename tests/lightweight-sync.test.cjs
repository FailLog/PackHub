const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { syncLightweight, checkLightweightUpdates, getLightweightMetadata, replaceDownloadedFile, svnCommand } = require('../electron/lightweight-sync.cjs');

test('retries transient Windows file replacement errors', async () => {
  const root = await fs.mkdtemp(path.join(__dirname, '.tmp-replace-'));
  try {
    const source = path.join(root, 'new.part');
    const destination = path.join(root, 'app.asar');
    await fs.writeFile(source, 'new contents');
    await fs.writeFile(destination, 'old contents');
    let attempts = 0;
    const rename = async (...args) => {
      attempts++;
      if (attempts < 3) { const error = new Error('busy'); error.code = 'EPERM'; throw error; }
      return fs.rename(...args);
    };
    await replaceDownloadedFile(source, destination, { rename, delay: async () => {} });
    assert.equal(attempts, 3);
    assert.equal(await fs.readFile(destination, 'utf8'), 'new contents');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('explains a persistently locked package file and preserves the existing version', async () => {
  const root = await fs.mkdtemp(path.join(__dirname, '.tmp-replace-'));
  try {
    const source = path.join(root, 'new.part');
    const destination = path.join(root, 'app.asar');
    await fs.writeFile(source, 'new contents');
    await fs.writeFile(destination, 'old contents');
    const rename = async () => { const error = new Error('busy'); error.code = 'EPERM'; throw error; };
    await assert.rejects(replaceDownloadedFile(source, destination, { rename, delay: async () => {} }), /文件可能正在运行或被系统占用/);
    assert.equal(await fs.readFile(destination, 'utf8'), 'old contents');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('a new quick sync leaves another run’s partial download untouched', async () => {
  const root = await fs.mkdtemp(path.join(__dirname, '.tmp-concurrent-stage-'));
  try {
    const repository = path.join(root, 'repository');
    const source = path.join(root, 'source');
    const target = path.join(root, 'package');
    const downloads = path.join(target, '.WindowsNoEditorSync', 'downloads');
    const partial = path.join(downloads, '4451d906-21f6-449b-8f90-86da08c72155.part');
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'game.dat'), 'revision one');
    run(svnadmin, ['create', repository]);
    const url = `${pathToFileURL(repository).href}/trunk`;
    run(svn, ['import', source, url, '-m', 'initial', '--non-interactive']);
    await fs.mkdir(downloads, { recursive: true });
    await fs.writeFile(partial, 'another active download');

    const result = await syncLightweight({ svnPath: svn, url, folder: target });
    assert.equal(result.downloaded, 1);
    assert.equal(await fs.readFile(partial, 'utf8'), 'another active download');
    assert.deepEqual(await fs.readdir(downloads), [path.basename(partial)]);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

const svn = process.env.SVN_EXE || 'C:\\Program Files\\TortoiseSVN\\bin\\svn.exe';
const svnadmin = path.join(path.dirname(svn), 'svnadmin.exe');
const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', windowsHide: true });

test('lightweight checkout and incremental update use SVN files without a working copy', async () => {
  const root = await fs.mkdtemp(path.join(__dirname, '.tmp-package-lightweight-'));
  try {
    const repository = path.join(root, 'repository');
    const source = path.join(root, 'source');
    const target = path.join(root, 'package');
    const workingCopy = path.join(root, 'working-copy');
    const gameDir = path.join(source, 'WindowsNoEditor');
    await fs.mkdir(gameDir, { recursive: true });
    await fs.writeFile(path.join(gameDir, 'Calabiyau.exe'), 'version 1');
    await fs.writeFile(path.join(gameDir, 'Version.txt'), '100001\n');
    await fs.writeFile(path.join(gameDir, 'old.txt'), 'remove later');
    run(svnadmin, ['create', repository]);
    const url = `${pathToFileURL(repository).href}/trunk`;
    run(svn, ['import', source, url, '-m', 'initial', '--non-interactive']);

    const progress = [];
    const first = await syncLightweight({ svnPath: svn, url, folder: target, onProgress: (value) => progress.push(value) });
    assert.equal(first.downloaded, 3);
    const final = progress.at(-1);
    const expectedBytes = Buffer.byteLength('version 1' + '100001\n' + 'remove later');
    assert.equal(final.bytes, expectedBytes);
    assert.equal(final.totalBytes, expectedBytes);
    assert.equal(final.total, 3);
    assert.equal(progress.some((value) => value.speed > 0 && value.bytes > 0), true);
    assert.equal(await fs.readFile(path.join(target, 'WindowsNoEditor', 'Calabiyau.exe'), 'utf8'), 'version 1');
    await assert.rejects(fs.access(path.join(target, '.svn')));
    const statePath = path.join(target, '.WindowsNoEditorSync', 'state.json');
    const state = JSON.parse(await fs.readFile(statePath, 'utf8'));
    assert.equal(state.url, url);
    assert.equal(Object.keys(state.files).length, 3);
    assert.equal(state.files['WindowsNoEditor/Calabiyau.exe'].hash, createHash('sha1').update('version 1').digest('hex'));
    const expectedDate = run(svn, ['info', '--xml', '-r', String(first.revision), `${url}/WindowsNoEditor/Version.txt@${first.revision}`, '--non-interactive']).match(/<date>([^<]+)<\/date>/)[1];
    assert.equal((await getLightweightMetadata({ svnPath: svn, url, folder: target })).buildCommittedAt, expectedDate);
    assert.equal(state.files['WindowsNoEditor/Version.txt'].committedAt, expectedDate);
    const legacyState = structuredClone(state);
    delete legacyState.files['WindowsNoEditor/Version.txt'].committedAt;
    delete legacyState.files['WindowsNoEditor/Version.txt'].author;
    await fs.writeFile(statePath, JSON.stringify(legacyState));
    assert.equal((await getLightweightMetadata({ svnPath: svn, url, folder: target })).buildCommittedAt, expectedDate);
    await fs.writeFile(statePath, JSON.stringify(state));
    assert.equal((await getLightweightMetadata({ svnPath: path.join(root, 'missing-svn.exe'), url, folder: target })).buildCommittedAt, expectedDate);
    await assert.rejects(getLightweightMetadata({ svnPath: svn, url: `${url}/wrong`, folder: target }), /地址与包体配置不一致/);
    assert.equal((await checkLightweightUpdates({ svnPath: svn, url, folder: target })).available, false);
    state.branchName = 'Trunk_Shipping';
    state.files['WindowsNoEditor/Calabiyau.exe'].mtimeNs = 1795484062251459400;
    state.files['WindowsNoEditor/Calabiyau.exe'].publishedAt = '2026-11-23T15:22:21Z';
    await fs.writeFile(statePath, JSON.stringify(state));
    assert.equal((await syncLightweight({ svnPath: svn, url, folder: target })).downloaded, 0);
    await assert.rejects(syncLightweight({ svnPath: svn, url: `${url}/wrong`, folder: target }), /地址与包体配置不一致/);

    await fs.writeFile(path.join(target, 'custom.ini'), 'keep local configuration');
    run(svn, ['checkout', url, workingCopy, '--non-interactive']);
    const wcGame = path.join(workingCopy, 'WindowsNoEditor');
    await fs.writeFile(path.join(wcGame, 'Calabiyau.exe'), 'version 2');
    run(svn, ['delete', path.join(wcGame, 'old.txt'), '--non-interactive']);
    await fs.writeFile(path.join(wcGame, 'new.txt'), 'new file');
    run(svn, ['add', path.join(wcGame, 'new.txt'), '--non-interactive']);
    run(svn, ['commit', workingCopy, '-m', 'update', '--non-interactive']);

    assert.equal((await checkLightweightUpdates({ svnPath: svn, url, folder: target })).available, true);
    const controller = new AbortController();
    await assert.rejects(syncLightweight({ svnPath: svn, url, folder: target, signal: controller.signal, onProgress: ({ processed }) => {
      if (processed === 1) controller.abort();
    } }), (error) => error.name === 'AbortError');
    assert.equal(JSON.parse(await fs.readFile(statePath, 'utf8')).lastSyncedRevision, first.revision);
    assert.equal((await checkLightweightUpdates({ svnPath: svn, url, folder: target })).available, true);
    const update = await syncLightweight({ svnPath: svn, url, folder: target });
    assert.equal(update.downloaded, 1);
    assert.equal(update.deleted, 1);
    assert.equal(await fs.readFile(path.join(target, 'WindowsNoEditor', 'Calabiyau.exe'), 'utf8'), 'version 2');
    assert.equal(await fs.readFile(path.join(target, 'WindowsNoEditor', 'new.txt'), 'utf8'), 'new file');
    assert.equal(await fs.readFile(path.join(target, 'custom.ini'), 'utf8'), 'keep local configuration');
    await assert.rejects(fs.access(path.join(target, 'WindowsNoEditor', 'old.txt')));
    assert.equal((await checkLightweightUpdates({ svnPath: svn, url, folder: target })).available, false);
    assert.equal((await syncLightweight({ svnPath: svn, url, folder: target })).downloaded, 0);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('SVNLite strategy batches binary files, handles translated files and updates from a revision diff', { timeout: 30000 }, async (t) => {
  const root = await fs.mkdtemp(path.join(__dirname, '.tmp-lite-strategy-'));
  try {
    const repository = path.join(root, 'repo');
    const source = path.join(root, 'source');
    const target = path.join(root, 'target');
    const wc = path.join(root, 'wc');
    await fs.mkdir(source);
    const contents = new Map(Array.from({ length: 36 }, (_, index) => [`binary-${index}.dat`, Buffer.from([index, 0, 255, 13, 10, index])]));
    contents.set('empty.dat', Buffer.alloc(0));
    contents.set('translated.txt', Buffer.from('first\nsecond\n'));
    contents.set('keyword.txt', Buffer.from('$Id$\n'));
    for (const [name, bytes] of contents) await fs.writeFile(path.join(source, name), bytes);
    run(svnadmin, ['create', repository]);
    const url = `${pathToFileURL(repository).href}/trunk`;
    run(svn, ['import', source, url, '-m', 'initial', '--non-interactive']);
    run(svn, ['checkout', url, wc, '--non-interactive']);
    run(svn, ['propset', 'svn:eol-style', 'CRLF', path.join(wc, 'translated.txt')]);
    run(svn, ['propset', 'svn:keywords', 'Id', path.join(wc, 'keyword.txt')]);
    run(svn, ['commit', wc, '-m', 'properties', '--non-interactive']);
    const calls = [];
    const command = async (exe, args, options) => { calls.push(args); return svnCommand(exe, args, options); };
    const first = await syncLightweight({ svnPath: svn, url, folder: target, command });
    const cats = calls.filter((args) => args[0] === 'cat');
    t.diagnostic(`Initial checkout: ${contents.size} files, ${cats.length} cat processes, ${cats.filter((args) => args.length > 4).length} multi-target requests`);
    assert.ok(cats.length < 10, `Expected batched SVN processes, got ${cats.length}`);
    assert.ok(cats.some((args) => args.filter((arg) => arg.startsWith(url)).length > 1));
    for (const [name, bytes] of contents) {
      const expected = name.endsWith('.txt') ? execFileSync(svn, ['cat', '-r', String(first.revision), `${url}/${name}@${first.revision}`]) : bytes;
      assert.deepEqual(await fs.readFile(path.join(target, name)), expected, name);
    }
    assert.equal((await checkLightweightUpdates({ svnPath: svn, url, folder: target })).available, false);

    await fs.writeFile(path.join(wc, 'binary-0.dat'), 'changed');
    run(svn, ['delete', path.join(wc, 'binary-1.dat')]);
    await fs.mkdir(path.join(wc, 'new directory'));
    await fs.writeFile(path.join(wc, 'new directory', 'hello #@你好.dat'), 'new nested file');
    run(svn, ['add', path.join(wc, 'new directory')]);
    run(svn, ['commit', wc, '-m', 'incremental']);
    calls.length = 0;
    const second = await syncLightweight({ svnPath: svn, url, folder: target, command });
    assert.ok(calls.some((args) => args[0] === 'diff' && args.includes('--summarize')));
    assert.equal(second.downloaded, 2);
    assert.equal(second.deleted, 1);
    assert.equal(await fs.readFile(path.join(target, 'new directory', 'hello #@你好.dat'), 'utf8'), 'new nested file');
    await assert.rejects(fs.access(path.join(target, 'binary-1.dat')));
    calls.length = 0;
    assert.equal((await syncLightweight({ svnPath: svn, url, folder: target, command })).downloaded, 0);
    assert.equal(calls.filter((args) => args[0] === 'list' || args[0] === 'cat').length, 0);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('resume validates completed file signatures, tolerates a truncated tail and excludes generated data', { timeout: 30000 }, async () => {
  const root = await fs.mkdtemp(path.join(__dirname, '.tmp-lite-resume-'));
  try {
    const repository = path.join(root, 'repo');
    const source = path.join(root, 'source');
    const target = path.join(root, 'target');
    await fs.mkdir(path.join(source, 'PM', 'Saved'), { recursive: true });
    await fs.writeFile(path.join(source, 'PM', 'Saved', 'generated.dat'), 'ignored');
    for (const name of ['one.dat', 'two.dat', 'three.dat']) await fs.writeFile(path.join(source, name), 'correct');
    run(svnadmin, ['create', repository]);
    const url = `${pathToFileURL(repository).href}/trunk`;
    run(svn, ['import', source, url, '-m', 'initial']);
    const controller = new AbortController();
    await assert.rejects(syncLightweight({ svnPath: svn, url, folder: target, signal: controller.signal, onProgress: ({ processed }) => {
      if (processed === 2) controller.abort();
    } }), { name: 'AbortError' });
    const journalPath = path.join(target, '.WindowsNoEditorSync', 'transfer-resume.jsonl');
    const journal = (await fs.readFile(journalPath, 'utf8')).trimEnd().split('\n').map(JSON.parse);
    assert.equal(journal.length, 3);
    await fs.writeFile(path.join(target, journal[1].name), 'altered'); // Same size, different mtime.
    const changedTime = new Date(Date.now() - 60000);
    await fs.utimes(path.join(target, journal[1].name), changedTime, changedTime);
    await fs.appendFile(journalPath, '{"name":');
    const requested = [];
    const command = async (exe, args, options) => { if (args[0] === 'cat') requested.push(...args.slice(3)); return svnCommand(exe, args, options); };
    const result = await syncLightweight({ svnPath: svn, url, folder: target, command });
    assert.equal(result.downloaded, 2);
    assert.equal(requested.some((url) => url.includes(journal[2].name)), false, 'Valid completed file is not downloaded again');
    for (const name of ['one.dat', 'two.dat', 'three.dat']) assert.equal(await fs.readFile(path.join(target, name), 'utf8'), 'correct');
    await assert.rejects(fs.access(path.join(target, 'PM', 'Saved', 'generated.dat')));
    await assert.rejects(fs.access(journalPath));
    assert.deepEqual(await fs.readdir(path.join(target, '.WindowsNoEditorSync', 'downloads')), []);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('incremental sync handles file-directory replacement and preserves locally edited removals', { timeout: 30000 }, async () => {
  const root = await fs.mkdtemp(path.join(__dirname, '.tmp-lite-replace-'));
  try {
    const repository = path.join(root, 'repo');
    const source = path.join(root, 'source');
    const target = path.join(root, 'target');
    const wc = path.join(root, 'wc');
    await fs.mkdir(path.join(source, 'tree'), { recursive: true });
    await fs.writeFile(path.join(source, 'tree', 'old.dat'), 'old');
    await fs.writeFile(path.join(source, 'file'), 'old file');
    await fs.writeFile(path.join(source, 'local.ini'), 'old config');
    run(svnadmin, ['create', repository]);
    const url = `${pathToFileURL(repository).href}/trunk`;
    run(svn, ['import', source, url, '-m', 'initial']);
    await syncLightweight({ svnPath: svn, url, folder: target });
    await fs.writeFile(path.join(target, 'local.ini'), 'locally edited config');
    run(svn, ['checkout', url, wc]);
    for (const name of ['tree', 'file', 'local.ini']) run(svn, ['delete', path.join(wc, name)]);
    await fs.writeFile(path.join(wc, 'tree'), 'now a file');
    await fs.mkdir(path.join(wc, 'file'));
    await fs.writeFile(path.join(wc, 'file', 'literal%20#@你好.dat'), 'now a directory');
    run(svn, ['add', path.join(wc, 'tree'), path.join(wc, 'file')]);
    run(svn, ['commit', wc, '-m', 'replacement']);
    const result = await syncLightweight({ svnPath: svn, url, folder: target });
    assert.equal(result.downloaded, 2);
    assert.equal(await fs.readFile(path.join(target, 'tree'), 'utf8'), 'now a file');
    assert.equal(await fs.readFile(path.join(target, 'file', 'literal%20#@你好.dat'), 'utf8'), 'now a directory');
    assert.equal(await fs.readFile(path.join(target, 'local.ini'), 'utf8'), 'locally edited config');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
