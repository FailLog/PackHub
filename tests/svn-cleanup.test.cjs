const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { cleanupWorkingCopy } = require('../electron/svn-cleanup.cjs');
const { parseSvnStatus } = require('../electron/svn-update-check.cjs');
const svn = process.env.SVN_EXE || 'C:\\Program Files\\TortoiseSVN\\bin\\svn.exe';
const run = (exe, args) => execFileSync(exe, args, { encoding: 'utf8', windowsHide: true });
const status = (folder) => parseSvnStatus(run(svn, ['status', '--verbose', '--xml', '--', folder]));

test('cleanup repairs root and external working-copy locks and preserves local files', async () => {
  const root = fs.mkdtempSync(path.join(__dirname, '.tmp-cleanup-'));
  try {
    const repository = path.join(root, 'repo');
    const target = path.join(root, 'target');
    run(path.join(path.dirname(svn), 'svnadmin.exe'), ['create', repository]);
    const url = pathToFileURL(repository).href;
    run(svn, ['mkdir', `${url}/trunk`, `${url}/external`, '-m', 'initial']);
    fs.mkdirSync(target);
    run(svn, ['checkout', `${url}/trunk`, target]);
    run(svn, ['propset', 'svn:externals', `${url}/external dependencies`, target]);
    run(svn, ['commit', target, '-m', 'external']);
    run(svn, ['update', target]);
    fs.writeFileSync(path.join(target, 'local.ini'), 'keep my account settings');
    for (const folder of [target, path.join(target, 'dependencies')]) {
      const db = new DatabaseSync(path.join(folder, '.svn', 'wc.db'));
      const id = db.prepare('SELECT id FROM WCROOT LIMIT 1').get().id;
      db.prepare('INSERT INTO WC_LOCK(wc_id,local_dir_relpath,locked_levels) VALUES(?,?,?)').run(id, '', -1);
      db.close();
      assert.equal(status(folder).cleanupRequired, true);
    }
    const messages = [];
    const result = await cleanupWorkingCopy({ svnPath: svn, folder: target, onOutput: (message) => messages.push(message) });
    assert.equal(result.verified, true);
    assert.equal(status(target).cleanupRequired, false);
    assert.equal(status(path.join(target, 'dependencies')).cleanupRequired, false);
    assert.equal(fs.readFileSync(path.join(target, 'local.ini'), 'utf8'), 'keep my account settings');
    assert.ok(messages.some((message) => message.includes('验证')));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('cleanup failures return the SVN error instead of reporting that cleanup started', async () => {
  const root = fs.mkdtempSync(path.join(__dirname, '.tmp-cleanup-'));
  try { await assert.rejects(cleanupWorkingCopy({ svnPath: svn, folder: root }), /E155007|working copy|工作副本/); }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('cleanup reports incomplete working copies as needing an update, without claiming a lock remains', async () => {
  const root = fs.mkdtempSync(path.join(__dirname, '.tmp-cleanup-'));
  try {
    const repository = path.join(root, 'repo');
    const target = path.join(root, 'target');
    run(path.join(path.dirname(svn), 'svnadmin.exe'), ['create', repository]);
    const url = pathToFileURL(repository).href;
    run(svn, ['mkdir', `${url}/trunk`, '-m', 'initial']);
    run(svn, ['checkout', `${url}/trunk`, target]);
    const db = new DatabaseSync(path.join(target, '.svn', 'wc.db'));
    db.prepare("UPDATE NODES SET presence = 'incomplete' WHERE local_relpath = '' AND op_depth = 0").run();
    db.close();
    const result = await cleanupWorkingCopy({ svnPath: svn, folder: target });
    assert.equal(result.incomplete, true);
    assert.match(result.message, /更新/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
