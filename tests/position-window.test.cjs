const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { stopProcessTree } = require('../electron/process-control.cjs');

const execFileAsync = promisify(execFile);

test('positions a visible window created by the launched process child', { skip: process.platform !== 'win32', timeout: 35000 }, async () => {
  const formScript = `Add-Type -AssemblyName System.Windows.Forms; $form = New-Object System.Windows.Forms.Form; $form.Text = 'Package window layout test'; $form.Width = 600; $form.Height = 400; [System.Windows.Forms.Application]::Run($form)`;
  const parentCode = `const { spawn } = require('node:child_process'); const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', ${JSON.stringify(formScript)}], { stdio: 'ignore', windowsHide: false }); console.log(child.pid); setInterval(() => {}, 1000);`;
  const parent = spawn(process.execPath, ['-e', parentCode], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const childPid = await new Promise((resolve, reject) => {
    parent.stdout.once('data', (chunk) => resolve(Number(String(chunk).trim())));
    parent.once('error', reject);
  });
  try {
    assert.ok(childPid > 0);
    const script = path.join(__dirname, '..', 'electron', 'position-window.ps1');
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-TargetPid', String(parent.pid), '-Index', '0', '-Count', '3', '-Width', '640', '-Height', '360', '-WorkX', '100', '-WorkY', '80', '-WorkWidth', '1280', '-WorkHeight', '720'], { encoding: 'utf8', windowsHide: true, timeout: 28000 });
    assert.match(stdout, /窗口已调整为 640x360/);
  } finally {
    await stopProcessTree(parent.pid).catch(() => {});
    await stopProcessTree(childPid).catch(() => {});
    parent.stdout.destroy();
  }
});

test('fills credentials into the matched child window without passing them on the command line', { skip: process.platform !== 'win32', timeout: 35000 }, async () => {
  const outputPath = path.join(__dirname, `.tmp-login-input-${process.pid}.json`);
  const formScript = `Add-Type -AssemblyName System.Windows.Forms; $form = New-Object System.Windows.Forms.Form; $form.Width = 640; $form.Height = 360; $form.StartPosition = 'Manual'; $account = New-Object System.Windows.Forms.TextBox; $account.SetBounds(220, 215, 200, 25); $password = New-Object System.Windows.Forms.TextBox; $password.SetBounds(220, 245, 200, 25); $form.Controls.AddRange(@($account, $password)); $timer = New-Object System.Windows.Forms.Timer; $timer.Interval = 200; $timer.Add_Tick({ [IO.File]::WriteAllText('${outputPath.replace(/'/g, "''")}', (@($account.Text, $password.Text) | ConvertTo-Json -Compress)) }); $timer.Start(); [System.Windows.Forms.Application]::Run($form)`;
  const parentCode = `const { spawn } = require('node:child_process'); const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', ${JSON.stringify(formScript)}], { stdio: 'ignore', windowsHide: false }); console.log(child.pid); setInterval(() => {}, 1000);`;
  const parent = spawn(process.execPath, ['-e', parentCode], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const childPid = await new Promise((resolve, reject) => {
    parent.stdout.once('data', (chunk) => resolve(Number(String(chunk).trim())));
    parent.once('error', reject);
  });
  try {
    const script = path.join(__dirname, '..', 'electron', 'position-window.ps1');
    const helper = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-TargetPid', String(parent.pid), '-Width', '640', '-Height', '360', '-WorkX', '100', '-WorkY', '80', '-FillLogin'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const output = [];
    helper.stdout.on('data', (chunk) => output.push(chunk));
    helper.stderr.on('data', (chunk) => output.push(chunk));
    helper.stdin.end(JSON.stringify({ username: 'user.test+1', password: 'P@ss!2026' }) + '\n');
    const exitCode = await new Promise((resolve, reject) => { helper.once('exit', resolve); helper.once('error', reject); });
    assert.equal(exitCode, 0, Buffer.concat(output).toString('utf8'));
    let values;
    for (let attempt = 0; attempt < 15; attempt++) {
      try { values = JSON.parse(await fs.readFile(outputPath, 'utf8')); break; }
      catch { await new Promise((resolve) => setTimeout(resolve, 200)); }
    }
    assert.deepEqual(values, ['user.test+1', 'P@ss!2026'], Buffer.concat(output).toString('utf8'));
  } finally {
    await stopProcessTree(parent.pid).catch(() => {});
    await stopProcessTree(childPid).catch(() => {});
    parent.stdout.destroy();
    await fs.rm(outputPath, { force: true });
  }
});
