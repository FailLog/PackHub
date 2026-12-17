const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const {
  claimWindowProcess, launcherExited, hasActivePackageInstance, discoverInstances,
  processExecutableForPackage, adoptChildProcesses, reconcileTrackedInstances
} = require('../electron/instance-lifecycle.cjs');

const item = { id: 'dev', name: '主干 Dev', folder: 'D:\\Cala\\Trunk\\Dev', executable: 'WindowsNoEditor\\Calabiyau.exe' };
const childExe = 'D:\\Cala\\Trunk\\Dev\\WindowsNoEditor\\PM\\Binaries\\Win64\\Calabiyau.exe';

test('resolves wrapper and PM game executables', () => {
  assert.equal(processExecutableForPackage(item, (file) => file === childExe), childExe);
  assert.equal(processExecutableForPackage(item, () => false), 'D:\\Cala\\Trunk\\Dev\\WindowsNoEditor\\Calabiyau.exe');
  assert.equal(processExecutableForPackage({ ...item, executable: 'Tools\\Editor.exe' }, () => true), 'D:\\Cala\\Trunk\\Dev\\Tools\\Editor.exe');
});

test('discovers multiple game processes and avoids duplicating tracked instances', () => {
  const processes = [36336, 38248].map((pid) => ({ pid, path: childExe, startedAt: '2026-12-11T03:00:00.000Z' }));
  const found = discoverInstances(processes, [item], [], (file) => file === childExe);
  assert.equal(found.length, 2);
  assert.deepEqual(found.map(({ pid, packageId, state }) => ({ pid, packageId, state })), [
    { pid: 36336, packageId: 'dev', state: 'running' }, { pid: 38248, packageId: 'dev', state: 'running' }
  ]);
  assert.deepEqual(discoverInstances(processes, [item], found, (file) => file === childExe), []);
});

test('discovers a game after its launcher exits and tracks its actual child PID', () => {
  const wrapper = 'D:\\Cala\\Trunk\\Dev\\WindowsNoEditor\\Calabiyau.exe';
  const found = discoverInstances([
    { pid: 111, path: wrapper },
    { pid: 222, path: childExe, ancestors: [111], startedAt: '2026-12-11T03:00:00.000Z' }
  ], [item], [], (file) => file === childExe);
  assert.equal(found.length, 1);
  assert.equal(found[0].pid, 222);
  assert.equal(found[0].launcherPid, 111);
  assert.equal(found[0].processStartedAt, '2026-12-11T03:00:00.000Z');
});

test('discovers the configured launcher executable when no PM child is observable', () => {
  const wrapper = 'D:\\Cala\\Trunk\\Dev\\WindowsNoEditor\\Calabiyau.exe';
  const found = discoverInstances([{ pid: 111, path: wrapper, startedAt: '2026-12-11T03:00:00.000Z' }], [item], [], (file) => file === childExe);
  assert.equal(found.length, 1);
  assert.equal(found[0].packageId, 'dev');
  assert.equal(found[0].pid, 111);
  assert.equal(found[0].launcherPid, 111);
});

test('prefers the PM child and avoids counting its wrapper as another running instance', () => {
  const wrapper = 'D:\\Cala\\Trunk\\Dev\\WindowsNoEditor\\Calabiyau.exe';
  const processes = [
    { pid: 111, path: wrapper, startedAt: '2026-12-11T03:00:00.000Z' },
    { pid: 222, path: childExe, ancestors: [111], startedAt: '2026-12-11T03:00:01.000Z' }
  ];
  const found = discoverInstances(processes, [item], [], (file) => file === childExe);
  assert.deepEqual(found.map((entry) => entry.pid), [222]);
  assert.equal(found[0].launcherPid, 111);
});

test('adopts a child into its tracked launcher instead of creating a duplicate', () => {
  const launcher = { id: 'launched', packageId: 'dev', pid: 111, launcherPid: 111, state: 'running' };
  const processes = [{ pid: 222, path: childExe, ancestors: [111], startedAt: '2026-12-11T03:00:00.000Z' }];
  assert.equal(adoptChildProcesses(processes, [item], [launcher], (file) => file === childExe), 1);
  assert.equal(launcher.pid, 222);
  assert.equal(launcher.windowPid, 222);
  assert.equal(launcher.processStartedAt, '2026-12-11T03:00:00.000Z');
  assert.deepEqual(discoverInstances(processes, [item], [launcher], (file) => file === childExe), []);
});

test('finds package processes by full path after launcher is gone', () => {
  const found = discoverInstances([
    { pid: 321, path: 'D:\\Cala\\Dist\\Shipping\\Dist-CN-Shipping.exe', startedAt: '2026-12-09T01:00:00.000Z' },
    { pid: 654, path: 'D:\\Other\\Dist-CN-Shipping.exe', startedAt: '2026-12-09T01:00:00.000Z' }
  ], [{ id: 'release', name: '发布 Shipping', folder: 'D:\\Cala\\Dist\\Shipping', executable: 'Dist-CN-Shipping.exe' }], []);
  assert.deepEqual(found.map((entry) => entry.pid), [321]);
  assert.equal(found[0].processStartedAt, found[0].startedAt);
});

test('does not duplicate processes already tracked by a launcher', () => {
  const found = discoverInstances(
    [{ pid: 321, path: 'D:\\Cala\\Dist\\Shipping\\Dist-CN-Shipping.exe' }],
    [{ id: 'release', name: '发布 Shipping', folder: 'D:\\Cala\\Dist\\Shipping', executable: 'Dist-CN-Shipping.exe' }],
    [{ id: 'launched', packageId: 'release', pid: 321, launcherPid: 321, state: 'running' }]
  );
  assert.deepEqual(found, []);
});

test('window owner replaces launcher PID and protects ownership', () => {
  const instance = { id: 'a', launcherPid: 111, pid: 111, state: 'running' };
  launcherExited(instance);
  assert.equal(instance.state, 'exited');
  claimWindowProcess([instance], instance, 222);
  assert.equal(instance.pid, 222);
  assert.equal(instance.state, 'running');
  launcherExited(instance);
  assert.equal(instance.state, 'running');
  assert.throws(() => claimWindowProcess([instance, { id: 'b', pid: 333, state: 'running' }], { id: 'b', pid: 333, state: 'running' }, 222), /已被其他实例/);
});

test('active-instance detection is package scoped', () => {
  const instances = [{ packageId: 'dev', state: 'exited' }, { packageId: 'other', state: 'running' }, { packageId: 'dev', state: 'running' }];
  assert.equal(hasActivePackageInstance(instances, 'dev'), true);
  instances[2].state = 'stopping';
  assert.equal(hasActivePackageInstance(instances, 'dev'), true);
  instances[2].state = 'exited';
  assert.equal(hasActivePackageInstance(instances, 'dev'), false);
});

test('marks disappeared and PID-reused processes as exited', () => {
  const instances = [
    { id: 'closed', packageId: 'dev', pid: 111, state: 'running' },
    { id: 'reused-path', packageId: 'dev', pid: 222, processStartedAt: '2026-12-11T03:00:00.000Z', state: 'running' },
    { id: 'reused-time', packageId: 'dev', pid: 333, processStartedAt: '2026-12-11T03:00:00.000Z', state: 'running' }
  ];
  const exited = reconcileTrackedInstances([
    { pid: 222, path: 'C:\\Windows\\System32\\notepad.exe', startedAt: '2026-12-11T03:10:00.000Z' },
    { pid: 333, path: childExe, startedAt: '2026-12-11T03:10:00.000Z' }
  ], [item], instances, (file) => file === childExe);
  assert.equal(exited, 3);
  assert.deepEqual(instances.map(({ state }) => state), ['exited', 'exited', 'exited']);
});

test('keeps a matching process and records its start time', () => {
  const instance = { id: 'live', packageId: 'dev', pid: 222, state: 'running' };
  const startedAt = '2026-12-11T03:00:00.000Z';
  assert.equal(reconcileTrackedInstances([{ pid: 222, path: childExe, startedAt }], [item], [instance], (file) => file === childExe), 0);
  assert.equal(instance.state, 'running');
  assert.equal(instance.processStartedAt, startedAt);
});

async function scan(payload) {
  const script = path.join(__dirname, '..', 'electron', 'running-processes.ps1');
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const output = [];
  const errors = [];
  child.stdout.on('data', (chunk) => output.push(chunk));
  child.stderr.on('data', (chunk) => errors.push(chunk));
  const closed = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolve() : reject(new Error(Buffer.concat(errors).toString('utf8') || 'exit ' + code)));
  });
  child.stdin.end(JSON.stringify(payload));
  await closed;
  return JSON.parse(Buffer.concat(output).toString('utf8'));
}

test('Windows scan finds processes by path and among multiple package paths', { skip: process.platform !== 'win32', timeout: 15000 }, async () => {
  const found = await scan(['C:\\missing-package\\Game.exe', process.execPath]);
  assert.ok(found.some((entry) => entry.pid === process.pid && entry.path.toLowerCase() === process.execPath.toLowerCase()));
});

test('Windows scan returns tracked PIDs even when their executable is outside package paths', { skip: process.platform !== 'win32', timeout: 15000 }, async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true, stdio: 'ignore' });
  try {
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    const found = await scan({ paths: [], pids: [child.pid] });
    assert.ok(found.some((entry) => entry.pid === child.pid && entry.path.toLowerCase() === process.execPath.toLowerCase()));
  } finally { child.kill(); }
});

test('Windows process scan preserves ancestry for concurrent children', { skip: process.platform !== 'win32', timeout: 15000 }, async () => {
  const children = [0, 1].map(() => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true, stdio: 'ignore' }));
  try {
    await Promise.all(children.map((child) => new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); })));
    const found = await scan([process.execPath]);
    for (const child of children) {
      const entry = found.find((process) => process.pid === child.pid);
      assert.ok(entry, 'missing child ' + child.pid);
      assert.ok(entry.ancestors.includes(process.pid), 'child ' + child.pid + ' lost its parent');
    }
  } finally { children.forEach((child) => child.kill()); }
});
