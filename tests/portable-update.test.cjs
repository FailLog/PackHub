const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const helper = path.resolve(__dirname, '../electron/install-portable-update.ps1');

test('portable update helper parses in Windows PowerShell 5', { skip: process.platform !== 'win32' }, () => {
  const pathBytes = Buffer.from(helper, 'utf8').toString('base64');
  const command = `$scriptPath = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${pathBytes}')); $tokens = $null; $errors = $null; [System.Management.Automation.Language.Parser]::ParseFile($scriptPath, [ref]$tokens, [ref]$errors) | Out-Null; if ($errors.Count) { $errors | ForEach-Object { Write-Error $_.Message }; exit 1 }`;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('portable update helper acknowledges startup, replaces the original EXE, and observes relaunch', { skip: process.platform !== 'win32', timeout: 30000 }, async () => {
  const root = await fs.mkdtemp(path.join(__dirname, '.tmp-portable-update-'));
  const source = path.join(root, 'source.exe');
  const target = path.join(root, 'target.exe');
  const marker = path.join(root, 'restart.ok');
  const started = path.join(root, 'started.ok');
  const log = path.join(root, 'install-error.log');
  const token = crypto.randomUUID();
  let child;
  try {
    await fs.copyFile(path.join(process.env.SystemRoot, 'System32', 'where.exe'), source);
    await fs.copyFile(path.join(process.env.SystemRoot, 'System32', 'notepad.exe'), target);
    const expected = crypto.createHash('sha256').update(await fs.readFile(source)).digest('hex');
    const { spawnPortableInstaller } = require('../electron/portable-installer.cjs');
    child = spawnPortableInstaller({ helper, parentId: 999999, source, target, marker, started, version: '0.2.19', token, log });
    const exit = new Promise(resolve => child.once('exit', resolve));
    let acknowledged = false;
    let replaced = false;
    for (let i = 0; i < 100; i++) {
      acknowledged ||= await fs.access(started).then(() => true, () => false);
      try { replaced = crypto.createHash('sha256').update(await fs.readFile(target)).digest('hex') === expected; } catch {}
      if (acknowledged && replaced) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(acknowledged, true, 'helper must report startup before the app exits');
    assert.equal(replaced, true, 'original EXE must contain the new bytes');
    await fs.writeFile(marker, '0.2.19');
    let timer;
    const status = await Promise.race([exit, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('helper did not finish')), 15000); })]).finally(() => clearTimeout(timer));
    assert.equal(status, 0, await fs.readFile(log, 'utf8').catch(() => ''));
    assert.equal(await fs.access(`${target}.${token}.backup`).then(() => true, () => false), false);
  } finally {
    if (child?.exitCode === null) child.kill();
    await fs.rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }).catch(() => {});
  }
});
