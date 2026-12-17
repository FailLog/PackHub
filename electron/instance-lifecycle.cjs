const path = require('node:path');
const fs = require('node:fs');

function claimWindowProcess(instances, instance, pid, processStartedAt = '') {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('游戏窗口进程 PID 无效');
  if (instances.some((other) => other.id !== instance.id && other.windowPid === pid && ['running', 'stopping'].includes(other.state))) {
    throw new Error('游戏窗口已被其他实例占用，目标程序可能复用了同一个进程');
  }
  instance.windowPid = pid;
  instance.pid = pid;
  if (processStartedAt) instance.processStartedAt = processStartedAt;
  instance.state = 'running';
}

function launcherExited(instance) {
  if (instance.state === 'running' && (!instance.windowPid || instance.windowPid === instance.launcherPid)) {
    instance.state = 'exited';
  }
}

function hasActivePackageInstance(instances, packageId) {
  return instances.some((instance) => instance.packageId === packageId && ['running', 'stopping'].includes(instance.state));
}

function normalizedExecutable(value) {
  return path.win32.normalize(String(value || '').replaceAll('/', '\\')).toLowerCase();
}

function processExecutableForPackage(item, existsSync = fs.existsSync) {
  const launcher = path.win32.resolve(item.folder, item.executable);
  const directory = path.win32.dirname(launcher);
  if (path.win32.basename(directory).toLowerCase() === 'windowsnoeditor') {
    const child = path.win32.join(directory, 'PM', 'Binaries', 'Win64', path.win32.basename(launcher));
    if (existsSync(child)) return child;
  }
  return launcher;
}

function adoptChildProcesses(processes, packages, instances, existsSync = fs.existsSync) {
  let adopted = 0;
  for (const item of packages) {
    if (item.kind === 'resource' || !item.folder || !item.executable) continue;
    const gamePath = normalizedExecutable(processExecutableForPackage(item, existsSync));
    for (const process of processes) {
      const pid = Number(process.pid);
      if (normalizedExecutable(process.path) !== gamePath || !Number.isSafeInteger(pid) || pid <= 0) continue;
      if (instances.some((instance) => instance.pid === pid && ['running', 'stopping'].includes(instance.state))) continue;
      const candidate = instances.find((instance) => instance.packageId === item.id && (!instance.windowPid || instance.windowPid === instance.launcherPid) &&
        ['running', 'exited'].includes(instance.state) && (process.ancestors || []).includes(instance.launcherPid) &&
        (instance.state !== 'exited' || (Number.isFinite(Date.parse(instance.startedAt || '')) &&
          Number.isFinite(Date.parse(process.startedAt || '')) &&
          Date.parse(process.startedAt) - Date.parse(instance.startedAt) < 120000)));
      if (candidate) { claimWindowProcess(instances, candidate, pid, process.startedAt || ''); adopted++; }
    }
  }
  return adopted;
}

function discoverInstances(processes, packages, instances, existsSync = fs.existsSync) {
  const packageByExecutable = new Map();
  for (const item of packages) {
    if (item.kind === 'resource' || !item.folder || !item.executable) continue;
    const launcher = normalizedExecutable(path.win32.resolve(item.folder, item.executable));
    const game = normalizedExecutable(processExecutableForPackage(item, existsSync));
    for (const executable of new Set([launcher, game])) {
      const matches = packageByExecutable.get(executable) || [];
      matches.push({ item, launcher, game });
      packageByExecutable.set(executable, matches);
    }
  }

  const found = [];
  const seenPids = new Set();
  for (const process of processes) {
    const pid = Number(process.pid);
    if (!Number.isSafeInteger(pid) || pid <= 0 || seenPids.has(pid)) continue;
    seenPids.add(pid);
    const matches = packageByExecutable.get(normalizedExecutable(process.path));
    if (!matches?.length) continue;
    const candidates = matches.filter(({ item }) => !instances.some((instance) => instance.packageId === item.id && [instance.pid, instance.launcherPid, instance.windowPid].includes(pid) && ['running', 'stopping'].includes(instance.state)));
    if (!candidates.length) continue;
    const match = candidates.length === 1 ? candidates[0] : candidates.find(({ item }) => item.id === candidates[0].item.id) || candidates[0];
    const { item, launcher: launcherPath, game } = match;
    const isLauncher = normalizedExecutable(process.path) === launcherPath;
    const launcher = !isLauncher && (process.ancestors || []).map((ancestor) => processes.find((candidate) => Number(candidate.pid) === ancestor && normalizedExecutable(candidate.path) === launcherPath)).find(Boolean);
    if (isLauncher && game !== launcherPath && processes.some((candidate) => normalizedExecutable(candidate.path) === game && (candidate.ancestors || []).includes(pid))) continue;

    const existing = instances.filter((instance) => [instance.pid, instance.launcherPid, instance.windowPid].includes(pid));
    if (existing.some((instance) => ['running', 'stopping'].includes(instance.state))) continue;
    const createdAt = Date.parse(process.startedAt || '');
    if (existing.some((instance) => {
      const trackedAt = Date.parse(instance.startedAt || '');
      return !Number.isFinite(createdAt) || !Number.isFinite(trackedAt) || Math.abs(createdAt - trackedAt) <= 15000;
    })) continue;

    found.push({
      id: `discovered:${pid}:${Number.isFinite(createdAt) ? createdAt : 'unknown'}`,
      packageId: item.id,
      packageName: item.name,
      accountName: '检测到的进程',
      pid,
      launcherPid: launcher ? Number(launcher.pid) : pid,
      windowPid: pid,
      startedAt: process.startedAt || new Date().toISOString(),
      processStartedAt: process.startedAt || '',
      state: 'running',
      windowStatus: '按游戏进程路径检测'
    });
  }
  return found;
}

function reconcileTrackedInstances(processes, packages, instances, existsSync = fs.existsSync) {
  const processByPid = new Map(processes.map((item) => [Number(item.pid), item]).filter(([pid]) => Number.isSafeInteger(pid) && pid > 0));
  const packageById = new Map(packages.map((item) => [item.id, item]));
  let exited = 0;

  for (const instance of instances) {
    if (instance.state !== 'running') continue;
    const pid = Number(instance.windowPid || instance.pid);
    if (!Number.isSafeInteger(pid) || pid <= 0) continue;
    const process = processByPid.get(pid);
    if (!process) {
      instance.state = 'exited';
      exited++;
      continue;
    }

    const item = packageById.get(instance.packageId);
    if (!item || item.kind === 'resource' || !item.folder || !item.executable) continue;
    const expectedPaths = new Set([
      normalizedExecutable(path.win32.resolve(item.folder, item.executable)),
      normalizedExecutable(processExecutableForPackage(item, existsSync))
    ]);
    const actualPath = normalizedExecutable(process.path);
    if (actualPath && !expectedPaths.has(actualPath)) {
      instance.state = 'exited';
      exited++;
      continue;
    }

    const observedStartedAt = Date.parse(process.startedAt || '');
    const trackedStartedAt = Date.parse(instance.processStartedAt || '');
    if (Number.isFinite(observedStartedAt) && Number.isFinite(trackedStartedAt) && Math.abs(observedStartedAt - trackedStartedAt) > 1500) {
      instance.state = 'exited';
      exited++;
      continue;
    }
    if (!instance.processStartedAt && process.startedAt) instance.processStartedAt = process.startedAt;
  }
  return exited;
}

module.exports = { claimWindowProcess, launcherExited, hasActivePackageInstance, discoverInstances, processExecutableForPackage, adoptChildProcesses, reconcileTrackedInstances };
