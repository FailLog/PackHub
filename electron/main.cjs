const { app, BrowserWindow, Tray, Menu, nativeTheme, ipcMain, dialog, shell, safeStorage, screen, Notification } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync, execFile } = require('node:child_process');
const { spawnPortableInstaller } = require('./portable-installer.cjs');
const { pathToFileURL } = require('node:url');
const { Readable, Transform } = require('node:stream');
const net = require('node:net');
const { pipeline } = require('node:stream/promises');
const { scanLocalWorkingCopies, detectGameExecutable } = require('./package-scan.cjs');
const { builtInPresets, builtInResourcePresets, normalizeSvnUrl, packageFromSvnUrl, resourceFromSvnUrl } = require('./package-catalog.cjs');
const configSearch = require('./config-search.cjs');
const { validateLaunchPlan, windowSlot, windowLaunchArgs, multiLaunchSaveFolder } = require('./launch-plan.cjs');
const { prepareGameWindowSettings } = require('./game-window-settings.cjs');
const { isProcessRunning, stopProcessTree } = require('./process-control.cjs');
const { claimWindowProcess, launcherExited, hasActivePackageInstance, discoverInstances, processExecutableForPackage, adoptChildProcesses, reconcileTrackedInstances } = require('./instance-lifecycle.cjs');
const { parseSvnStatus, needsSvnCleanup } = require('./svn-update-check.cjs');
const { cleanupWorkingCopy } = require('./svn-cleanup.cjs');
const { createAutoUpdater } = require('./auto-update.cjs');
const { createDownloadQueue, shouldQueueDownload } = require('./download-queue.cjs');
const { restoreTransferHistory, snapshotTransferHistory } = require('./transfer-history.cjs');
const { normalizeSettings, settingsPatch, applyRuntimeSettings } = require('./app-settings.cjs');
const { syncLightweight, checkLightweightUpdates, getLightweightMetadata } = require('./lightweight-sync.cjs');
const { configureLauncher, currentGameExecutable, officialLauncherVersion, disableAdvance, readLauncherConfig } = require('./launcher-config.cjs');
const { startLauncher } = require('./launcher-process.cjs');
const { serverPresets, validateServer } = require('./server-presets.cjs');
const { environments: privateEnvironments, pipelines: privatePipelines, resourceRole, resourceFiles, configureDsagent } = require('./private-server.cjs');
const { addLauncherPresets, launcherPresetFor, resolveOfficialGamePath, localLauncherProfile } = require('./launcher-presets.cjs');
const { distributionConfig } = require('./distribution-config.cjs');
const { applyOtaDefault } = require('./ota-default.cjs');
const { resolveSvnPath } = require('./svn-resolver.cjs');
const { createOtaHost } = require('./ota-host.cjs');
const { checkoutSubpath, checkoutFolder, resourceCheckoutFolder } = require('./checkout-folder.cjs');
const otaDistribution = distributionConfig();

// Some managed Windows desktops cannot launch Electron's sandboxed renderer.
app.commandLine.appendSwitch('no-sandbox');
app.setName('包管理 Demo');
const smoke = process.argv.includes('--smoke-test');
if (smoke) app.setPath('userData', path.join(fs.realpathSync.native(require('node:os').tmpdir()), `package-demo-smoke-${process.pid}`));
const hasSingleInstanceLock = smoke || app.requestSingleInstanceLock();
let window;
let secondLaunchPending = false;
let tray = null;
let quitting = false;
let data;
let launcherPresetsAdded = false;
let resourcePresetsAdded = false;
let otaDefaultAdded = false;
let interruptedTransfersRecovered = false;
let packageRegionsRepaired = false;
let verifiedUpdate = null;
let otaHost = null;
let otaHostError = '';
let svnPath = '';
const jobs = new Map();
const downloadQueue = createDownloadQueue(2);
const resourceDownloadQueue = createDownloadQueue(2);
const transfers = [];
const instances = new Map();
let discoveringProcesses = false;
let stateRevision = 0;
const launchReservations = new Map();
const appIconPath = path.join(__dirname, '..', 'build', 'icon.ico');
const packageMetadata = new Map();
const updateChecks = new Map();
const cleanupResults = new Map();
const launching = new Map();
let scanController = null;
const privateRuntime = { environment: '', starting: false, running: false, error: '', startedAt: '' };
const privateOutput = [];
const selectedScanFolders = new Set();
const updateCheckPromises = new Map();
let smokeScanRoot = '';
const filename = () => path.join(app.getPath('userData'), 'data.json');
const transferLogFile = (id) => path.join(app.getPath('userData'), 'transfer-logs', `${crypto.createHash('sha256').update(String(id)).digest('hex')}.log`);
let transferLogDirectoryReady = false;
function appendTransferLog(transfer, message) {
  try {
    if (!transferLogDirectoryReady) { fs.mkdirSync(path.dirname(transferLogFile(transfer.id)), { recursive: true }); transferLogDirectoryReady = true; }
    fs.appendFileSync(transferLogFile(transfer.id), `${new Date().toLocaleString('zh-CN', { hour12: false })} ${String(message)}\n`, 'utf8');
  } catch (error) { trace(`transfer log write failed: ${error.message}`); }
}
function rememberTransfer(transfer) {
  transfers.unshift(transfer);
  for (const old of transfers.splice(30)) fs.promises.unlink(transferLogFile(old.id)).catch(() => {});
  saveData();
}
const externalScript = (name) => path.join(__dirname.replace(/app\.asar(?=[\\/]|$)/, 'app.asar.unpacked'), name);
const trace = (message) => { try { fs.appendFileSync(path.join(require('node:os').tmpdir(), 'package-demo-startup.log'), `${new Date().toISOString()} ${process.pid} ${message}\n`); } catch {} };
const sourceType = (folder) => fs.existsSync(path.join(folder, '.svn')) ? 'svn' : fs.existsSync(path.join(folder, '.WindowsNoEditorSync', 'state.json')) ? 'sync' : '';
const itemSourceType = (item) => item.kind === 'resource' && fs.existsSync(item.folder) && fs.statSync(item.folder).isDirectory() && !fs.existsSync(path.join(item.folder, '.svn')) && !item.url ? 'local' : sourceType(item.folder);
const updatableSourceType = (item) => item.kind === 'resource' ? (sourceType(item.folder) === 'svn' ? 'svn' : '') : sourceType(item.folder);
function launcherPublicProfile(profile) {
  const local = localLauncherProfile(profile);
  const officialGamePath = local.officialGamePath || (local.launcherExe ? resolveOfficialGamePath(local) : '');
  const result = { ...local, officialGamePath, launcherInstalled: Boolean(local.launcherExe && fs.existsSync(local.launcherExe)), officialInstalled: !officialGamePath || fs.existsSync(path.join(officialGamePath, local.region === 'overseas' ? 'Strinova.exe' : 'Calabiyau.exe')) };
  if (!local.launcherExe) { result.currentGameInstalled = false; return result; }
  try {
    const current = readLauncherConfig({ launcherExe: local.launcherExe, region: local.region, savedRoot: process.env.LOCALAPPDATA || path.join(require('node:os').homedir(), 'AppData', 'Local') });
    result.currentGamePath = current.gamePath;
    result.currentGameInstalled = current.currentGameInstalled;
  } catch { result.currentGameInstalled = false; }
  return result;
}
function loginItemPath() { return process.env.PORTABLE_EXECUTABLE_FILE || process.execPath; }
function loginItemSettings() { return { path: loginItemPath() }; }
const publicData = () => ({ revision: stateRevision, packages: data.packages.map((item) => ({ ...item, sourceType: itemSourceType(item), checkedOut: Boolean(itemSourceType(item)), metadata: packageMetadata.get(item.id) || null, cleanup: cleanupResults.get(item.id) || null, updateCheck: pendingUpdates.has(item.id) ? { state: 'queued' } : updateChecks.get(item.id) || null })), pendingOrder: autoUpdater.order, queueOrder: [...downloadQueue.order, ...resourceDownloadQueue.order], presets: data.presets.map((preset) => ({ ...preset, checkoutSubpath: preset.kind === 'resource' ? '' : checkoutSubpath(preset) })), accounts: data.accounts.map(({ secret, ...account }) => ({ ...account, hasPassword: Boolean(secret) })), launchers: data.launchers.map(launcherPublicProfile), serverPresets, privateProfiles: Object.fromEntries(privateEnvironments.map((environment) => [environment, privateProfile(environment)])), privateRuntime, privateOutput, svn: Boolean(svnPath), jobs: [...jobs.values()].map(({ child, completion, ...job }) => job), transfers, instances: [...instances.values()], launching: [...launching.keys()], appVersion: app.getVersion(), portableUpdate: Boolean(app.isPackaged && process.env.PORTABLE_EXECUTABLE_FILE), otaUrl: data.otaUrl || '', otaHost: { enabled: Boolean(data.otaHostEnabled), status: otaHost?.status || 'stopped', error: otaHostError, directory: otaHost?.directory || '' }, settings: publicSettings(), launchAtLogin: app.getLoginItemSettings(loginItemSettings()).openAtLogin });
function publish() { if (window && !window.isDestroyed()) { stateRevision++; window.webContents.send('state:changed', publicData()); } }
function log() { schedulePublish(); }
function showPackageNotification(title, body) {
  if (!Notification.isSupported()) return;
  new Notification({ title, body, icon: appIconPath }).show();
}
function localPackageRevision(item) {
  if (sourceType(item.folder) === 'sync') {
    try { return String(JSON.parse(fs.readFileSync(path.join(item.folder, '.WindowsNoEditorSync', 'state.json'), 'utf8')).lastSyncedRevision || ''); } catch {}
  }
  return String(packageMetadata.get(item.id)?.revision || '');
}
async function withLaunching(id, work) {
  launching.set(id, (launching.get(id) || 0) + 1);
  schedulePublish();
  try { return await work(); }
  finally { const count = launching.get(id) - 1; if (count) launching.set(id, count); else launching.delete(id); schedulePublish(); }
}
async function withLaunchReservation(id, work) {
  launchReservations.set(id, (launchReservations.get(id) || 0) + 1);
  try { return await work(); }
  finally {
    const count = launchReservations.get(id) - 1;
    if (count) launchReservations.set(id, count); else launchReservations.delete(id);
  }
}
function assertPackageNotRunning(item) {
  if (item.kind !== 'resource' && (launchReservations.has(item.id) || hasActivePackageInstance([...instances.values()], item.id))) {
    throw new Error('该包的游戏正在启动或运行，请关闭所有实例后再更新');
  }
}
function readData() {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  const parsed = fs.existsSync(filename()) ? JSON.parse(fs.readFileSync(filename(), 'utf8')) : { packages: [], presets: [], accounts: [] };
  const previousOtaUrl = parsed.otaUrl || '';
  applyOtaDefault(parsed, distributionConfig().otaUrl || '');
  otaDefaultAdded = !previousOtaUrl && Boolean(parsed.otaUrl);
  if (!Array.isArray(parsed.packages) || !Array.isArray(parsed.accounts)) throw new Error('配置文件格式无效');
  interruptedTransfersRecovered = Array.isArray(parsed.transferHistory) && parsed.transferHistory.some((entry) => ['running', 'canceling'].includes(entry.state));
  parsed.transferHistory = restoreTransferHistory(parsed.transferHistory);
  if (!Array.isArray(parsed.launchers)) {
    const old = parsed.launcher;
    const preset = serverPresets.find((entry) => entry.id === old?.serverId) || serverPresets.find((entry) => entry.id === (old?.region === 'overseas' ? 'overseas-experience' : 'cn-advance'));
    const dirServer = old?.dirServer || preset?.address || '';
    const dirVersion = old?.dirVersion || preset?.version || '0.0.0.0';
    parsed.launchers = old?.launcherExe ? [{ id: crypto.randomUUID(), name: preset?.name || '本地启动器', packageId: old.packageId || '', region: old.region === 'overseas' ? 'overseas' : 'cn', launcherExe: old.launcherExe, serverId: preset && dirServer === preset.address && dirVersion === preset.version ? preset.id : 'custom', dirServer, dirVersion, launcherVersion: old.launcherVersion || '9.9.9.99' }] : [];
  }
  delete parsed.launcher;
  launcherPresetsAdded = addLauncherPresets(parsed, () => crypto.randomUUID());
  if (launcherPresetsAdded) for (const profile of parsed.launchers) {
    if (!profile.pathOnly || profile.launcherVersion || !profile.officialGamePath) continue;
    try { profile.launcherVersion = readLauncherConfig({ launcherExe: profile.launcherExe, region: profile.region, savedRoot: process.env.LOCALAPPDATA || path.join(require('node:os').homedir(), 'AppData', 'Local') }).launcherVersion || '9.9.9.99'; }
    catch { profile.launcherVersion = '9.9.9.99'; }
  }
  parsed.settings = normalizeSettings(parsed.settings);
  if (!parsed.privateProfiles || typeof parsed.privateProfiles !== 'object' || Array.isArray(parsed.privateProfiles)) parsed.privateProfiles = {};
  if (!parsed.pullHistory || typeof parsed.pullHistory !== 'object' || Array.isArray(parsed.pullHistory)) parsed.pullHistory = {};
  for (const item of parsed.packages) {
    if (['quick', 'stable'].includes(item.pullMode) && item.folder && item.url) parsed.pullHistory[pullHistoryKey(item.folder, item.url)] = item.pullMode;
  }
  if (!Array.isArray(parsed.presets)) {
    parsed.presets = parsed.packages.map(({ id, name, category, url, folder, executable, envUser, envPassword }) => ({ id, name, category, url, folder, executable, envUser, envPassword }));
    parsed.packages = parsed.packages.filter((item) => Boolean(itemSourceType(item)));
  }
  const catalog = [...builtInPresets(), ...parsed.presets.filter((item) => item.kind !== 'resource')];
  for (const item of parsed.packages) {
    if (item.kind === 'resource') continue;
    const identity = item.url ? packageFromSvnUrl(item.url, catalog) : null;
    const expected = identity?.region === 'overseas' || /(^|[\\/])Strinova\.exe$/i.test(item.executable || '') ? 'overseas' : null;
    if (expected && item.region !== expected) { item.region = expected; packageRegionsRepaired = true; }
  }
  if (!parsed.catalogVersion || parsed.catalogVersion < 2) {
    // v2 adds the overseas placeholder presets. They have no URL yet, so
    // de-duplicate by id rather than by URL.
    const existingIds = new Set(parsed.presets.map((item) => item.id));
    for (const preset of builtInPresets()) {
      if (!existingIds.has(preset.id)) parsed.presets.push(preset);
    }
    parsed.catalogVersion = 2;
  }
  if (!parsed.resourceCatalogVersion || parsed.resourceCatalogVersion < 2) {
    const resourceKey = (item) => `${item.region || 'cn'}:${normalizeSvnUrl(item.url).toLowerCase()}`;
    const existing = new Set(parsed.presets.filter((item) => item.kind === 'resource').map(resourceKey));
    const existingIds = new Set(parsed.presets.map((item) => item.id));
    const presets = builtInResourcePresets().filter((item) => !parsed.resourceCatalogVersion || item.region === 'overseas');
    for (const preset of presets) {
      if (!existing.has(resourceKey(preset)) && !existingIds.has(preset.id)) parsed.presets.push(preset);
    }
    parsed.resourceCatalogVersion = 2;
    resourcePresetsAdded = true;
  }
  return parsed;
}
function publicSettings() { return normalizeSettings(data.settings); }
function applyAppSettings(options = {}) {
  applyRuntimeSettings({
    ...options, settings: publicSettings(), nativeTheme, autoUpdater,
    setLoginItemSettings: (value) => { if (!smoke) app.setLoginItemSettings({ ...value, ...loginItemSettings() }); },
  });
}
function saveData() {
  data.transferHistory = snapshotTransferHistory(transfers);
  const target = filename();
  const temporary = `${target}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
  if (fs.existsSync(target)) fs.copyFileSync(target, `${target}.backup`);
  try { fs.renameSync(temporary, target); }
  catch (error) {
    if (error.code !== 'EXDEV') throw error;
    fs.copyFileSync(temporary, target);
    fs.unlinkSync(temporary);
  }
  schedulePublish();
}
function privateProfile(environment) {
  const saved = data.privateProfiles?.[environment] || {};
  const find = (role) => data.packages.find((item) => item.checkedOut !== false && resourceRole(item, environment) === role);
  return {
    outerId: saved.outerId || find('outer')?.id || '',
    battleId: saved.battleId || find('battle')?.id || '',
  };
}
function privateItems(environment) {
  const profile = privateProfile(environment);
  const match = (id, role) => data.packages.find((item) => item.id === id && resourceRole(item, environment) === role);
  return {
    outer: match(profile.outerId, 'outer'),
    battle: match(profile.battleId, 'battle'),
  };
}
function checkPrivatePort() {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port: 20013 });
    const finish = (open) => { socket.destroy(); resolve(open); };
    socket.setTimeout(1000);
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.once('timeout', () => finish(false));
  });
}
function privateLog(message) {
  privateOutput.push({ at: new Date().toISOString(), message });
  if (privateOutput.length > 40) privateOutput.shift();
  schedulePublish();
}
function knownPresets() {
  return new Map([...builtInPresets(), ...data.presets].filter((preset) => preset.url).map((preset) => [normalizeSvnUrl(preset.url), preset]));
}
function required(list, id, label) { const item = list.find((entry) => entry.id === id); if (!item) throw new Error(`${label}不存在`); return item; }
function urlValue(value) {
  const url = new URL(String(value || '').trim());
  if (!['http:', 'https:', 'svn:', 'svn+ssh:', 'file:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('请输入不含账号密码的完整 SVN 地址');
  return url.toString();
}
function absoluteFolder(value) {
  const folder = String(value || '').trim();
  if (!path.isAbsolute(folder) || folder.includes('\0')) throw new Error('请选择本地绝对路径');
  return path.normalize(folder);
}
function executableValue(value, optional = false) {
  const executable = String(value || '').trim();
  if (optional && !executable) return '';
  if (!executable || path.isAbsolute(executable) || executable.includes('\0') || executable.split(/[\\/]/).includes('..') || path.extname(executable).toLowerCase() !== '.exe') throw new Error('启动路径需填写包目录下的相对 EXE 路径');
  return executable;
}
function envValues(value) {
  const envUser = String(value.envUser || 'PACKAGE_USERNAME').trim();
  const envPassword = String(value.envPassword || 'PACKAGE_PASSWORD').trim();
  if (![envUser, envPassword].every((key) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) || envUser === envPassword) throw new Error('环境变量名无效或重复');
  return { envUser, envPassword };
}
function packageValues(value, optionalExe = false) {
  const resource = value.kind === 'resource';
  if (resource && !['server', 'config', 'other'].includes(value.resourceType)) throw new Error('请选择有效的资源类型');
  const name = String(value.name || '').trim();
  if (!name || name.length > 80) throw new Error('包名称应为 1 至 80 字');
  const category = String(value.category || '').trim();
  if (category.length > 32) throw new Error('分类名称不能超过 32 字');
  if (value.region && !['cn', 'overseas'].includes(value.region)) throw new Error('地区无效');
  const region = value.region || (resource ? 'cn' : 'cn');
  return { name, category, region, url: value.url ? urlValue(value.url) : '', executable: resource ? '' : executableValue(value.executable, optionalExe), ...envValues(value), ...(resource ? { kind: 'resource', resourceType: value.resourceType } : {}) };
}
function assertUniqueFolder(folder, ignoredId = '') {
  if (data.packages.some((entry) => entry.id !== ignoredId && path.normalize(entry.folder).toLowerCase() === folder.toLowerCase())) throw new Error('该本地目录已在包体列表中');
}
function pullHistoryKey(folder, url) { return `${path.normalize(folder).toLowerCase()}\n${normalizeSvnUrl(url)}`; }
function recordedPullMode(folder, url) {
  const current = data.packages.find((item) => path.normalize(item.folder).toLowerCase() === path.normalize(folder).toLowerCase() && normalizeSvnUrl(item.url) === normalizeSvnUrl(url));
  const mode = ['quick', 'stable'].includes(current?.pullMode) ? current.pullMode : data.pullHistory[pullHistoryKey(folder, url)];
  return mode === 'quick' || mode === 'stable' ? mode : 'unknown';
}
function targetExe(item) {
  if (item.kind === 'resource') throw new Error('资源条目不支持游戏启动');
  const root = fs.realpathSync(item.folder);
  const candidate = fs.realpathSync(path.resolve(root, item.executable));
  const relative = path.relative(root, candidate);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) || path.extname(candidate).toLowerCase() !== '.exe' || !fs.statSync(candidate).isFile()) throw new Error('启动文件必须是包目录内的 EXE');
  return candidate;
}
function scanWindowsProcesses(executablePaths, processIds = []) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', externalScript('running-processes.ps1')], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const output = [];
    const errors = [];
    const timeout = setTimeout(() => child.kill(), 15000);
    child.stdout.on('data', (chunk) => output.push(chunk));
    child.stderr.on('data', (chunk) => errors.push(chunk));
    child.once('error', (error) => { clearTimeout(timeout); reject(error); });
    child.once('close', (code) => {
      clearTimeout(timeout);
      if (code !== 0) { reject(new Error(Buffer.concat(errors).toString('utf8').trim() || `进程扫描脚本退出码 ${code}`)); return; }
      try {
        const parsed = JSON.parse(Buffer.concat(output).toString('utf8').trim() || '[]');
        resolve(Array.isArray(parsed) ? parsed : parsed ? [parsed] : []);
      } catch (error) { reject(new Error(`解析运行进程列表失败：${error.message}`)); }
    });
    child.stdin.end(JSON.stringify({ paths: executablePaths, pids: processIds }));
  });
}
async function discoverPackageProcesses() {
  if (process.platform !== 'win32' || !data?.packages?.length || discoveringProcesses) return;
  const executablePaths = [];
  for (const item of data.packages) {
    if (item.kind === 'resource') continue;
    try { executablePaths.push(targetExe(item), processExecutableForPackage(item)); } catch {}
  }
  if (!executablePaths.length) return;
  discoveringProcesses = true;
  try {
    const tracked = [...instances.values()];
    const processIds = tracked.filter((instance) => ['running', 'stopping'].includes(instance.state))
      .flatMap((instance) => [instance.pid, instance.windowPid, instance.launcherPid])
      .map(Number).filter((pid) => Number.isSafeInteger(pid) && pid > 0);
    const processes = await scanWindowsProcesses([...new Set(executablePaths.map((value) => value.toLowerCase()))], [...new Set(processIds)]);
    const runningBeforeReconcile = new Set(tracked.filter((instance) => instance.state === 'running').map((instance) => instance.id));
    const adopted = adoptChildProcesses(processes, data.packages, tracked);
    const discovered = discoverInstances(processes, data.packages, tracked);
    const exited = reconcileTrackedInstances(processes, data.packages, tracked);
    for (const instance of discovered) instances.set(instance.id, instance);
    if (adopted || discovered.length || exited) {
      for (const instance of tracked.filter((entry) => runningBeforeReconcile.has(entry.id) && entry.state === 'exited')) {
        log(`${instance.packageName}：游戏进程 ${instance.windowPid || instance.pid} 已退出`);
      }
      schedulePublish();
    }
  } catch (error) { log(`运行状态扫描失败：${error.message}`, 'error'); }
  finally { discoveringProcesses = false; }
}
async function fillCheckoutExecutable(item) {
  if (item.kind === 'resource' || item.executable && fs.existsSync(path.join(item.folder, item.executable))) return;
  const detected = await detectGameExecutable(item.folder);
  if (!detected) { log(`${item.name}：未能唯一识别启动 EXE，请在包体详情中设置`); return; }
  if (!data.packages.some((entry) => entry.id === item.id)) return;
  item.executable = detected;
  saveData();
  log(`${item.name}：已识别启动 EXE ${detected}`, 'success');
  schedulePublish();
}
function locateSvn() {
  const registryDirectories = [];
  if (process.platform === 'win32') {
    for (const key of ['HKLM\\SOFTWARE\\TortoiseSVN', 'HKLM\\SOFTWARE\\WOW6432Node\\TortoiseSVN', 'HKCU\\Software\\TortoiseSVN']) {
      try {
        const result = spawnSync('reg.exe', ['query', key, '/v', 'Directory'], { encoding: 'utf8', windowsHide: true, timeout: 2000 });
        const match = String(result.stdout || '').match(/\\bDirectory\\s+REG_SZ\\s+(.+?)\\s*$/im);
        if (match) registryDirectories.push(match[1]);
      } catch {}
    }
  }
  svnPath = resolveSvnPath({ env: process.env, existsSync: (candidate) => { try { return fs.statSync(candidate).isFile(); } catch { return false; } }, registryDirectories });
}
function localBuildVersion(folder) {
  for (const relative of ['WindowsNoEditor/Version.txt', 'Version.txt']) {
    const file = path.join(folder, relative);
    try { if (fs.statSync(file).isFile()) return { version: fs.readFileSync(file, 'utf8').trim().split(/\r?\n/)[0].slice(0, 80), file }; } catch {}
  }
  return { version: '', file: '' };
}
function refreshPackageMetadata(item) {
  if (sourceType(item.folder) === 'sync') {
    let revision = '';
    try { revision = String(JSON.parse(fs.readFileSync(path.join(item.folder, '.WindowsNoEditorSync', 'state.json'), 'utf8')).lastSyncedRevision || ''); } catch {}
    packageMetadata.set(item.id, { version: localBuildVersion(item.folder).version, revision, commits: [], loading: true, error: '' });
    schedulePublish();
    return getLightweightMetadata({ svnPath, url: item.url, folder: item.folder }).then((metadata) => {
      if (data.packages.some((entry) => entry.id === item.id)) packageMetadata.set(item.id, { version: localBuildVersion(item.folder).version, ...metadata, loading: false });
      schedulePublish();
    }).catch((error) => {
      if (data.packages.some((entry) => entry.id === item.id)) packageMetadata.set(item.id, { version: localBuildVersion(item.folder).version, revision, commits: [], loading: false, error: error.message });
      schedulePublish();
    });
  }
  if (!svnPath || !fs.existsSync(path.join(item.folder, '.svn'))) return Promise.resolve();
  const { version, file } = localBuildVersion(item.folder);
  packageMetadata.set(item.id, { version, revision: '', commits: [], loading: true, error: '' });
  schedulePublish();
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', externalScript('svn-metadata.ps1'), '-SvnPath', svnPath, '-Folder', item.folder, '-VersionPath', file], { encoding: 'utf8', windowsHide: true, timeout: 20000, maxBuffer: 1024 * 1024 }, (error, stdout) => {
      let metadata;
      try { metadata = JSON.parse(stdout.trim()); } catch { metadata = { revision: '', commits: [], error: error?.message || 'SVN 元数据读取失败' }; }
      if (data.packages.some((entry) => entry.id === item.id)) packageMetadata.set(item.id, { version: localBuildVersion(item.folder).version, revision: metadata.revision || '', buildRevision: metadata.buildRevision || '', buildCommittedAt: metadata.buildCommittedAt || '', buildAuthor: metadata.buildAuthor || '', commits: Array.isArray(metadata.commits) ? metadata.commits.slice(0, 12).map((entry) => ({ revision: String(entry.revision || ''), author: String(entry.author || '').slice(0, 100), date: String(entry.date || ''), message: String(entry.message || '').slice(0, 1000) })) : [], loading: false, error: metadata.error || error?.message || '' });
      schedulePublish();
      resolve();
    });
  });
}
let metadataTimer = null;
// Use a fixed 250 ms publish window.  A continuous SVN stream must not keep
// pushing the next UI update further into the future.
function schedulePublish() {
  if (metadataTimer) return;
  metadataTimer = setTimeout(() => { metadataTimer = null; publish(); }, 250);
}
function publishNow() { clearTimeout(metadataTimer); metadataTimer = null; publish(); }
async function refreshAllPackageMetadata() {
  const queue = data.packages.filter((item) => Boolean(updatableSourceType(item)));
  const workers = Math.min(2, queue.length);
  await Promise.all(Array.from({ length: workers }, async () => {
    while (queue.length) await refreshPackageMetadata(queue.shift());
  }));
}
async function localDrives() {
  if (smoke && smokeScanRoot) return [smokeScanRoot];
  const command = "[System.IO.DriveInfo]::GetDrives() | Where-Object { ($_.DriveType -eq 'Fixed' -or $_.DriveType -eq 'Removable') -and $_.IsReady } | ForEach-Object { $_.RootDirectory.FullName }";
  const output = await new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', windowsHide: true, timeout: 15000 }, (error, stdout) => resolve(error ? '' : stdout));
  });
  const roots = output.split(/\r?\n/).map((root) => root.trim()).filter((root) => /^[A-Z]:\\$/i.test(root));
  const available = roots.length ? roots : 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((letter) => `${letter}:\\`).filter((root) => fs.existsSync(root));
  return available.sort((left, right) => left.localeCompare(right));
}
async function workingCopyUrl(folder) {
  if (!svnPath) return '';
  return new Promise((resolve) => {
    execFile(svnPath, ['info', '--show-item', 'url', '--non-interactive', folder], { encoding: 'utf8', windowsHide: true, timeout: 15000 }, (error, stdout) => resolve(error ? '' : stdout.trim()));
  });
}
async function checkPackageUpdate(id) {
  const item = required(data.packages, id, '包');
  if (itemSourceType(item) === 'local') throw new Error('本地资源没有 SVN 更新地址；修改本地文件后搜索会自动刷新');
  if (!svnPath) throw new Error('未找到 svn.exe，无法检查更新');
  if (updateCheckPromises.has(id)) return updateCheckPromises.get(id);
  if (jobs.has(id)) return { available: false, busy: true };
  const previous = updateChecks.get(id);
  updateChecks.set(id, { state: 'checking', cleanupRequired: previous?.cleanupRequired });
  schedulePublish();
  const promise = (async () => {
    try {
      const result = sourceType(item.folder) === 'sync'
        ? await checkLightweightUpdates({ svnPath, url: item.url, folder: item.folder })
        : await new Promise((resolve, reject) => {
          execFile(svnPath, ['status', '--show-updates', '--verbose', '--xml', '--non-interactive', '--', item.folder], { encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
            if (error) { reject(new Error((stderr || error.message).trim())); return; }
            try { resolve(parseSvnStatus(stdout)); } catch (error) { reject(error); }
          });
        });
      if (data.packages.includes(item)) {
        updateChecks.set(id, { state: result.cleanupRequired ? 'cleanup' : result.incomplete ? 'incomplete' : result.available ? 'available' : 'current', ...result, checkedAt: new Date().toISOString() });
        if (result.available && !result.cleanupRequired && previous?.state !== 'available' && !smoke) {
          const revision = localPackageRevision(item);
          showPackageNotification(`${item.name} 有更新`, `当前版本 r${revision || '未知'}`);
        }
      }
      return result;
    } catch (error) {
      const cleanupRequired = needsSvnCleanup(error.message);
      if (data.packages.includes(item)) updateChecks.set(id, { state: cleanupRequired ? 'cleanup' : 'error', cleanupRequired, message: error.message.slice(0, 300) });
      throw error;
    } finally { updateCheckPromises.delete(id); schedulePublish(); }
  })();
  updateCheckPromises.set(id, promise);
  return promise;
}
async function checkPackageUpdates(kind = 'package') {
  const items = data.packages.filter((item) => (item.kind === 'resource') === (kind === 'resource') && updatableSourceType(item) && !jobs.has(item.id));
  const results = await Promise.allSettled(items.map((item) => checkPackageUpdate(item.id)));
  return { checked: items.length, failed: results.filter((result) => result.status === 'rejected').length };
}
async function updatePackage(id, queuePriority = null) {
  const item = required(data.packages, id, '包');
  if (jobs.has(id)) return { started: false, busy: true };
  if (updateChecks.get(id)?.incomplete && !updateChecks.get(id)?.cleanupRequired) return runSvn(id, 'update', 'stable', queuePriority);
  const result = await checkPackageUpdate(id);
  if (result.cleanupRequired) throw new Error('工作副本需要清理，请先点击包体卡片上的“清理”');
  if (jobs.has(id)) return { started: false, busy: true, completion: jobs.get(id).completion };
  if (!result.available && !result.incomplete) return { started: false, current: true };
  return runSvn(id, 'update', 'stable', queuePriority);
}
function runLightweight(id, action) {
  const item = required(data.packages, id, '包');
  const oldRevision = localPackageRevision(item);
  const controller = new AbortController();
  const transfer = { id: crypto.randomUUID(), packageId: id, packageName: item.name, action, mode: 'quick', state: 'running', message: action === 'checkout' ? '正在快速拉取...' : '正在快速更新...', processed: 0, bytes: 0, speed: 0, startedAt: new Date().toISOString(), finishedAt: '', events: [] };
  const event = (message, type = 'info') => { appendTransferLog(transfer, message); transfer.events.push({ time: new Date().toISOString(), message: String(message).slice(0, 500), type }); if (transfer.events.length > 120) transfer.events.splice(1, transfer.events.length - 120); };
  rememberTransfer(transfer);
  const job = { id, action, state: 'running', message: transfer.message, processed: 0, child: { kill: () => controller.abort() } };
  jobs.set(id, job);
  log(`${item.name}：${job.message}`);
  job.completion = Promise.resolve().then(() => syncLightweight({ svnPath, url: item.url, folder: item.folder, signal: controller.signal, onProgress: (progress) => {
    job.message = progress.message;
    job.processed = progress.processed; job.bytes = progress.bytes || job.bytes || 0; job.speed = progress.speed || 0; transfer.bytes = job.bytes; transfer.speed = job.speed;
    job.total = transfer.total = progress.total || 0;
    job.totalBytes = transfer.totalBytes = progress.totalBytes || 0;
    transfer.message = progress.message;
    transfer.processed = progress.processed;
    event(progress.message, 'output');
    schedulePublish();
  } })).then(async (result) => {
    transfer.state = 'done';
    transfer.newRevision = String(result.revision || '');
    transfer.message = `已同步至 r${result.revision}，下载 ${result.downloaded} 个文件，删除 ${result.deleted} 个文件`;
    event(transfer.message, 'success');
    if (action === 'checkout') { data.pullHistory[pullHistoryKey(item.folder, item.url)] = 'quick'; saveData(); }
    await fillCheckoutExecutable(item).catch((error) => log(`${item.name}：识别启动 EXE 失败：${error.message}`, 'error'));
    updateChecks.set(id, { state: 'current', checkedAt: new Date().toISOString() });
    void refreshPackageMetadata(item);
    log(`${item.name}：${transfer.message}`, 'success');
    if (action === 'update') showPackageNotification(`${item.name} 更新完成`, `r${oldRevision || '?'} -> r${transfer.newRevision || '?'}`);
    return { success: true, message: transfer.message };
  }).catch((error) => {
    transfer.state = controller.signal.aborted ? 'canceled' : 'failed';
    transfer.message = controller.signal.aborted ? '快速同步已取消，可再次更新以继续' : error.message;
    event(transfer.message, 'error');
    log(`${item.name}：${transfer.message}`, 'error');
    return { success: false, message: transfer.message };
  }).finally(() => {
    transfer.finishedAt = new Date().toISOString();
    jobs.delete(id);
    saveData();
    schedulePublish();
  });
  return { started: true, completion: job.completion };
}
function runSvn(id, action, pullMode = 'stable', queuePriority = null) {
  if (!['checkout', 'update', 'cleanup'].includes(action)) return executeSvn(id, action, pullMode);
  if (!svnPath) throw new Error('未找到 svn.exe，请安装 TortoiseSVN 命令行工具');
  if (jobs.has(id)) throw new Error('该包已有进行中的 SVN 任务');
  const item = required(data.packages, id, '包');
  if (action === 'checkout' && fs.existsSync(item.folder) && fs.readdirSync(item.folder).length) throw new Error('拉取目录已存在且非空，请选择空目录');
  if (action === 'update' && !sourceType(item.folder)) throw new Error('本地目录不是 SVN 工作副本或快速同步包');
  if (action === 'cleanup' && sourceType(item.folder) !== 'svn') throw new Error('本地目录不是 SVN 工作副本');
  if (!shouldQueueDownload(item)) return executeSvn(id, action, pullMode);
  const queue = item.kind === 'resource' ? resourceDownloadQueue : downloadQueue;
  const priority = queuePriority ?? (action === 'checkout' ? 0 : data.packages.indexOf(item) + 1);
  const queuedJob = { id, action, state: 'queued', message: action === 'cleanup' ? '等待清理位置' : '等待下载位置', processed: 0, priority };
  jobs.set(id, queuedJob);
  const task = queue.enqueue(() => {
    jobs.delete(id);
      queuedJob.state = 'running';
    queuedJob.message = action === 'cleanup' ? '正在启动 SVN 清理' : '正在启动 SVN 任务';
    schedulePublish();
    const started = executeSvn(id, action, pullMode);
    return started.completion;
  }, id, priority);
  if (task.state === 'queued') {
    queuedJob.completion = task.completion;
    queuedJob.child = { kill: () => {
      if (task.cancel()) { jobs.delete(id); log(`${item.name}：排队任务已取消`); schedulePublish(); }
    } };
    log(`${item.name}：等待下载位置，最多同时处理 2 个包`);
  }
  return { started: true, completion: task.completion };
}
function executeSvn(id, action, pullMode = 'stable') {
  if (!svnPath) throw new Error('未找到 svn.exe，请安装 TortoiseSVN 命令行工具');
  if (jobs.has(id)) throw new Error('该包已有进行中的 SVN 任务');
  const item = required(data.packages, id, '包');
  if (action === 'rollback') assertPackageNotRunning(item);
  if (action === 'rollback' && (item.kind === 'resource' || sourceType(item.folder) !== 'svn')) throw new Error('仅 SVN 包体工作副本支持回退修订号');
  if ((action === 'checkout' && pullMode === 'quick') || (action === 'update' && sourceType(item.folder) === 'sync')) return runLightweight(id, action);
  if (action === 'checkout' && fs.existsSync(item.folder) && fs.readdirSync(item.folder).length) throw new Error('拉取目录已存在且非空，请选择空目录');
  if (action !== 'checkout' && !fs.existsSync(path.join(item.folder, '.svn'))) throw new Error('本地目录不是 SVN 工作副本');
  if (action === 'cleanup') return runCleanup(item);
  if (action === 'checkout') fs.mkdirSync(path.dirname(item.folder), { recursive: true });
  const names = { checkout: '拉取', update: '更新', rollback: '回退', repair: '修复', cleanup: '清理 SVN' };
  if (!names[action]) throw new Error('不支持的 SVN 操作');
  const args = action === 'checkout'
    ? ['--non-interactive', 'checkout', item.url, item.folder]
    : action === 'update' ? ['--non-interactive', 'update', item.folder]
      : action === 'rollback' ? require('./svn-revision.cjs').rollbackArgs(pullMode, item.folder)
      : ['cleanup', '--non-interactive', '--', item.folder];
  const child = spawn(svnPath, args, { windowsHide: true });
  const oldRevision = ['update', 'rollback'].includes(action) ? localPackageRevision(item) : '';
  const transfer = { id: crypto.randomUUID(), packageId: id, packageName: item.name, action, mode: 'stable', state: 'running', message: `正在${names[action]}...`, processed: 0, oldRevision, newRevision: '', startedAt: new Date().toISOString(), finishedAt: '', events: [] };
  const event = (message, type = 'info') => { appendTransferLog(transfer, message); transfer.events.push({ time: new Date().toISOString(), message: String(message).slice(0, 500), type }); if (transfer.events.length > 120) transfer.events.splice(1, transfer.events.length - 120); };
  event(`开始${names[action]} SVN 工作副本`);
  rememberTransfer(transfer);
  let finish;
  const completion = new Promise((resolve) => { finish = resolve; });
  const job = { id, action, state: 'running', message: transfer.message, processed: 0, child, completion };
  jobs.set(id, job);
  log(`${item.name}：${job.message}`);
  let pending = '';
  child.stdout.on('data', (chunk) => {
    pending += chunk.toString('utf8');
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const revision = line.match(/(?:updated\s+to\s+revision|at\s+revision)\s+(\d+)|(?:已更新至|当前为)版本\s*(\d+)/i);
      if (revision) transfer.newRevision = revision[1] || revision[2];
      if (/^\s*[AUDCGEMU?!~R]\s+/.test(line)) job.processed++; const matched = line.match(/(\d+(?:\.\d+)?)\s*(bytes|KB|MB|GB)\/s/i); if (matched) { const unit = { bytes: 1, kb: 1024, mb: 1024 * 1024, gb: 1024 * 1024 * 1024 }[matched[2].toLowerCase()]; job.speed = Math.round(Number(matched[1]) * unit); job.bytes += job.speed; transfer.bytes = job.bytes; transfer.speed = job.speed; }
      job.message = line.trim();
      event(job.message, 'output');
    }
    transfer.processed = job.processed;
    transfer.message = job.message;
    schedulePublish();
  });
  child.stderr.on('data', (chunk) => { for (const line of chunk.toString('utf8').split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean)) { job.message = line; transfer.message = line; event(line, 'error'); } schedulePublish(); });
  child.on('error', (error) => { job.message = error.message; transfer.message = error.message; event(error.message, 'error'); });
  child.on('close', (code) => {
    jobs.delete(id);
    transfer.state = code === 0 ? 'done' : transfer.state === 'canceling' ? 'canceled' : 'failed';
    transfer.message = code === 0 && action === 'rollback' ? `已回退至 r${pullMode}` : pending.trim() || job.message;
    if (code === 0 && action === 'rollback') transfer.newRevision = String(pullMode);
    const finalRevision = transfer.message.match(/(?:updated\s+to\s+revision|at\s+revision)\s+(\d+)|(?:已更新至|当前为)版本\s*(\d+)/i);
    if (finalRevision) transfer.newRevision = finalRevision[1] || finalRevision[2];
    if (pending.trim()) event(pending.trim(), 'output');
    transfer.finishedAt = new Date().toISOString();
    event(code === 0 ? `SVN ${names[action]}完成` : `SVN 任务${transfer.state === 'canceled' ? '已取消' : '失败'}，退出码 ${code}`, code === 0 ? 'success' : 'error');
    log(`${item.name}：${code === 0 ? '完成' : `失败 (${code})`} ${transfer.message}`, code === 0 ? 'success' : 'error');
    finish({ success: code === 0, message: transfer.message });
    if (code === 0 && action === 'checkout') { data.pullHistory[pullHistoryKey(item.folder, item.url)] = item.pullMode; saveData(); }
    if (code === 0 && ['checkout', 'update'].includes(action)) { updateChecks.set(id, { state: 'current', checkedAt: new Date().toISOString() }); void fillCheckoutExecutable(item).catch((error) => log(`${item.name}：识别启动 EXE 失败：${error.message}`, 'error')); void refreshPackageMetadata(item); if (action === 'update') showPackageNotification(`${item.name} 更新完成`, `r${transfer.oldRevision || '?'} -> r${transfer.newRevision || '?'}`); }
    if (code === 0 && action === 'rollback') { updateChecks.delete(id); void refreshPackageMetadata(item).then(() => checkPackageUpdate(id)).catch(() => {}); showPackageNotification(`${item.name} 已回退`, `工作副本已切换到 r${pullMode}`); }
    if (code !== 0 && needsSvnCleanup(transfer.events.map((entry) => entry.message).join('\n'))) updateChecks.set(id, { state: 'cleanup', cleanupRequired: true, message: transfer.message });
    if (code === 0 && ['cleanup', 'repair'].includes(action)) void checkPackageUpdate(id).catch(() => {});
    if (code !== 0 && transfer.state === 'canceled') void checkPackageUpdate(id).catch(() => {});
    saveData();
    schedulePublish();
  });
  return { started: true, completion };
}
function runCleanup(item) {
  const id = item.id;
  const controller = new AbortController();
  const transfer = { id: crypto.randomUUID(), packageId: id, packageName: item.name, action: 'cleanup', mode: item.pullMode || 'unknown', state: 'running', message: '正在清理 SVN 工作副本', processed: 0, startedAt: new Date().toISOString(), events: [] };
  const event = (message, type = 'output') => { appendTransferLog(transfer, message); transfer.message = message; transfer.events.push({ time: new Date().toISOString(), message: String(message).slice(0, 500), type }); if (transfer.events.length > 120) transfer.events.splice(1, transfer.events.length - 120); schedulePublish(); };
  const job = { id, action: 'cleanup', state: 'running', message: transfer.message, child: { kill: () => controller.abort() } };
  jobs.set(id, job);
  cleanupResults.set(id, { state: 'running' });
  rememberTransfer(transfer);
  publishNow();
  job.completion = cleanupWorkingCopy({ svnPath, folder: item.folder, signal: controller.signal, onOutput: (message) => { job.message = message; event(message); } }).then((result) => {
    transfer.state = 'done';
    event(result.message, 'success');
    cleanupResults.set(id, { state: 'done', message: result.message });
    updateChecks.set(id, { state: result.incomplete ? 'incomplete' : 'unknown', cleanupRequired: false, incomplete: result.incomplete });
    log(`${item.name}：${result.message}`, 'success');
    return { success: true, ...result };
  }).catch((error) => {
    transfer.state = controller.signal.aborted ? 'canceled' : 'failed';
    const message = controller.signal.aborted ? 'SVN 清理已终止' : error.message;
    event(message, 'error');
    cleanupResults.set(id, { state: 'failed', message });
    updateChecks.set(id, { state: 'cleanup', cleanupRequired: true, message });
    log(`${item.name}：${message}`, 'error');
    return { success: false, message };
  }).finally(() => {
    transfer.finishedAt = new Date().toISOString();
    jobs.delete(id);
    saveData();
    publishNow();
  });
  return { started: true, completion: job.completion };
}
const pendingUpdates = new Set();
const autoUpdater = createAutoUpdater({
  candidates: () => data.packages.filter((item) => updatableSourceType(item)).map((item) => ({ id: item.id, name: item.name, autoUpdate: item.autoUpdate, busy: jobs.has(item.id) || launchReservations.has(item.id), bypassQueue: item.kind === 'resource', priority: data.packages.indexOf(item) })),
  check: checkPackageUpdate,
  update: (id) => { const item = required(data.packages, id, '包'); pendingUpdates.delete(id); const task = runSvn(id, 'update'); log(`${item.name}：自动更新已开始`); return task.completion; },
  onError: (error, item) => { if (item) pendingUpdates.delete(item.id); log(`${item ? item.name || item.id : '自动更新'}：${error.message}`, 'error'); },
  onState: (id, state) => { if (state === 'queued') pendingUpdates.add(id); else pendingUpdates.delete(id); schedulePublish(); },
});
function beginCheckout(value, pullMode = 'stable') {
  if (!svnPath) throw new Error('未找到 svn.exe，无法拉取包体');
  if (value.kind === 'resource' && pullMode === 'quick') throw new Error('资源使用完整 SVN 拉取，以保留所有文件和外部依赖');
  const values = packageValues(value, true);
  const folder = absoluteFolder(value.folder);
  assertUniqueFolder(folder);
  if (fs.existsSync(folder) && fs.readdirSync(folder).length) throw new Error('拉取目录已存在且非空，请选择空目录');
  // SVN on Windows needs the checkout target to have a resolvable path.
  fs.mkdirSync(folder, { recursive: true });
  const item = { id: crypto.randomUUID(), ...values, url: urlValue(value.url), folder, autoUpdate: false, pullMode: pullMode === 'quick' ? 'quick' : 'stable' };
  data.packages.push(item);
  try { const started = runSvn(item.id, 'checkout', pullMode === 'quick' ? 'quick' : 'stable'); saveData(); return { id: item.id, started: started.started, mode: pullMode === 'quick' ? 'quick' : 'stable' }; }
  catch (error) { data.packages = data.packages.filter((entry) => entry.id !== item.id); throw error; }
}
ipcMain.handle('window:minimize', () => window.minimize());
ipcMain.handle('window:maximize', () => window.isMaximized() ? window.unmaximize() : window.maximize());
ipcMain.handle('window:close', () => { if (publicSettings().closeToTray) { window.hide(); return; } quitting = true; window.close(); });
function register() {
  ipcMain.handle('load', async () => { await discoverPackageProcesses(); return publicData(); });
  const configResource = (id) => {
    const item = data.packages.find((entry) => entry.id === id && entry.kind === 'resource' && entry.resourceType === 'config');
    if (!item || !item.folder || !fs.existsSync(item.folder) || !fs.statSync(item.folder).isDirectory()) throw new Error('请选择可用的配置表资源目录');
    return item;
  };
  ipcMain.handle('config-search:tables', (_event, id) => configSearch.listTables(configResource(id).folder));
  ipcMain.handle('config-search:query', (_event, id, tableId, term, page, force) => configSearch.searchTable(configResource(id).folder, tableId, term, page, force));
  ipcMain.handle('settings:save', (_event, value) => {
    const previous = publicSettings();
    const previousUrl = data.otaUrl || '';
    const next = settingsPatch(previous, value);
    let nextUrl = previousUrl;
    if ('otaUrl' in value) {
      const raw = String(value.otaUrl || '').trim();
      if (raw) {
        let url;
        try { url = new URL(raw); } catch { throw new Error('更新地址须填写 HTTP(S) 服务器地址和端口'); }
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) throw new Error('更新地址须为不含账号密码的 HTTP(S) 地址');
      }
      nextUrl = raw;
    }
    data.settings = next;
    data.otaUrl = nextUrl;
    try { saveData(); applyAppSettings({ previous }); }
    catch (error) {
      data.settings = previous; data.otaUrl = previousUrl;
      try { saveData(); applyAppSettings({ previous: next }); } catch {}
      throw error;
    }
    return { ...publicSettings(), otaUrl: data.otaUrl };
  });
  ipcMain.handle('ota:save', (_event, value) => {
    const raw = String(value || '').trim();
    if (raw) { const url = new URL(raw); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) throw new Error('更新地址须为不含账号密码的 HTTP(S) 服务器地址'); }
    data.otaUrl = raw; saveData(); return { url: raw };
  });
  ipcMain.handle('ota-host:set-enabled', async (_event, enabled) => {
    if (enabled && !data.otaUrl) throw new Error('未配置 OTA 地址，无法启动更新服务');
    if (enabled) {
      if (!otaHost || otaHost.address !== new URL(data.otaUrl).origin) {
        await otaHost?.stop();
        otaHost = createOtaHost({ address: data.otaUrl, directory: path.join(app.getPath('userData'), 'ota-published') });
      }
      try { await otaHost.start(); otaHostError = ''; data.otaHostEnabled = true; }
      catch (error) { data.otaHostEnabled = false; otaHostError = error.code === 'EADDRINUSE' ? '端口已被占用' : error.code === 'EADDRNOTAVAIL' ? '配置的内网 IP 不属于本机' : error.message; saveData(); publish(); throw new Error(`OTA 服务启动失败：${otaHostError}`); }
    } else { data.otaHostEnabled = false; await otaHost?.stop(); otaHostError = ''; }
    saveData(); publish(); return publicData().otaHost;
  });
  ipcMain.handle('ota-host:publish', async () => {
    if (!data.otaHostEnabled || otaHost?.status !== 'running') throw new Error('请先启动本机 OTA 服务');
    const picked = await dialog.showOpenDialog(window, { properties: ['openFile'], filters: [{ name: 'PackageLauncher portable', extensions: ['exe'] }] });
    if (picked.canceled || !picked.filePaths[0]) return null;
    const version = path.basename(picked.filePaths[0]).match(/^PackageLauncher-(\d+\.\d+\.\d+(?:[-.][A-Za-z0-9.-]+)?)\.exe$/)?.[1];
    if (!version) throw new Error('请选择 PackageLauncher-主.次.修订.exe 格式的便携包');
    const numeric = (value) => value.split(/[.-]/).slice(0, 3).map((part) => Number(part) || 0);
    const a = numeric(version), b = numeric(app.getVersion());
    const newer = a.some((part, index) => part > b[index] && a.slice(0, index).every((prior, i) => prior === b[i]));
    const same = a.every((part, index) => part === b[index]);
    if (!newer && !same) throw new Error('发布版本不能低于当前主程序版本');
    const result = otaHost.publish(picked.filePaths[0]);
    publish(); return { version: result.version, sha256: result.sha256 };
  });
  const updateManifest = async () => {
    if (!data.otaUrl) throw new Error('请先配置更新清单地址');
    const configuredUrl = new URL(data.otaUrl);
    const manifestUrl = ['', '/'].includes(configuredUrl.pathname) ? new URL('/manifest.json', configuredUrl) : configuredUrl;
    const response = await fetch(manifestUrl, { signal: AbortSignal.timeout(15000), cache: 'no-store' });
    if (!response.ok) throw new Error('读取更新清单失败：HTTP ' + response.status);
    const manifest = await response.json();
    if (!/^\d+\.\d+\.\d+(?:[-.][A-Za-z0-9.-]+)?$/.test(manifest.version || '') || !/^[a-f0-9]{64}$/i.test(manifest.sha256 || '')) throw new Error('更新清单版本或 SHA-256 格式错误');
    const url = new URL(manifest.url, manifestUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) throw new Error('更新包地址无效');
    const compare = (left, right) => { const a = left.split('.').map(Number), b = right.split('.').map(Number); for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1; return 0; };
    return { version: manifest.version, url: url.href, sha256: manifest.sha256.toLowerCase(), available: compare(manifest.version, app.getVersion()) > 0 };
  };
  ipcMain.handle('ota:check', async () => { const manifest = await updateManifest(); return { version: manifest.version, available: manifest.available }; });
  ipcMain.handle('ota:download', async () => {
    verifiedUpdate = null;
    const manifest = await updateManifest();
    if (!manifest.available) throw new Error('当前没有更高版本');
    const dir = path.join(app.getPath('userData'), 'updates'); fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, `PackageLauncher-${manifest.version}.exe`);
    const temporary = `${target}.${crypto.randomUUID()}.tmp`;
    const response = await fetch(manifest.url, { signal: AbortSignal.timeout(30 * 60 * 1000) });
    if (!response.ok || !response.body) throw new Error('下载更新包失败：HTTP ' + response.status);
    const hash = crypto.createHash('sha256');
    let received = 0, lastProgress = 0;
    const total = Number(response.headers.get('content-length')) || 0;
    try {
      await pipeline(Readable.fromWeb(response.body), new Transform({ transform(chunk, _encoding, callback) { hash.update(chunk); received += chunk.length; const now = Date.now(); if (now - lastProgress > 200) { lastProgress = now; if (!window.isDestroyed()) window.webContents.send('ota:progress', { received, total }); } callback(null, chunk); } }), fs.createWriteStream(temporary));
      if (hash.digest('hex') !== manifest.sha256) throw new Error('更新包 SHA-256 校验失败');
      fs.renameSync(temporary, target);
      verifiedUpdate = { path: target, version: manifest.version, sha256: manifest.sha256 };
    } catch (error) { try { fs.unlinkSync(temporary); } catch {} throw error; }
    return { path: target, version: manifest.version };
  });
  ipcMain.handle('ota:show-download', (_event, downloadedPath) => {
    const updates = path.join(app.getPath('userData'), 'updates');
    const source = path.resolve(String(downloadedPath || ''));
    if (path.dirname(source).toLowerCase() !== updates.toLowerCase() || !/^PackageLauncher-[\w.-]+\.exe$/i.test(path.basename(source)) || !fs.existsSync(source)) throw new Error('更新包路径无效');
    shell.showItemInFolder(source);
    return { shown: true };
  });
  ipcMain.handle('ota:install', async (_event, downloadedPath) => {
    const original = process.env.PORTABLE_EXECUTABLE_FILE;
    if (!app.isPackaged || !original || !fs.existsSync(original)) throw new Error('仅已打包的便携版可自动安装更新');
    const updates = path.join(app.getPath('userData'), 'updates');
    const source = path.resolve(String(downloadedPath || ''));
    if (path.dirname(source).toLowerCase() !== updates.toLowerCase() || !/^PackageLauncher-[\w.-]+\.exe$/i.test(path.basename(source)) || !fs.existsSync(source)) throw new Error('更新包路径无效');
    if (!verifiedUpdate || source.toLowerCase() !== verifiedUpdate.path.toLowerCase() || path.basename(source) !== `PackageLauncher-${verifiedUpdate.version}.exe`) throw new Error('更新包未在本次运行中完成校验，请重新下载');
    const digest = await new Promise((resolve, reject) => { const hash = crypto.createHash('sha256'); const stream = fs.createReadStream(source); stream.on('data', (chunk) => hash.update(chunk)); stream.on('error', reject); stream.on('end', () => resolve(hash.digest('hex'))); });
    if (digest !== verifiedUpdate.sha256) throw new Error('更新包校验失败，请重新下载');
    const token = crypto.randomUUID();
    const marker = path.join(updates, `restart-${token}.ok`);
    const started = path.join(updates, `install-${token}.started`);
    const helper = path.join(updates, `install-${token}.ps1`);
    fs.copyFileSync(externalScript('install-portable-update.ps1'), helper);
    const userDataDir = process.argv.find((arg) => arg.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length) || '';
    const child = spawnPortableInstaller({ launcher: externalScript('ota-helper-launcher.exe'), helper, parentId: process.pid, source, target: original, marker, started, version: verifiedUpdate.version, token, userDataDir, log: path.join(updates, 'install-error.log') });
    child.once('exit', (code) => { if (code === 0) { try { fs.unlinkSync(helper); } catch {} } });
    try {
      await new Promise((resolve, reject) => {
        let settled = false;
        const finish = (error) => { if (settled) return; settled = true; clearInterval(poll); clearTimeout(timeout); child.off('error', onError); child.off('exit', onExit); error ? reject(error) : resolve(); };
        const onError = (error) => finish(error);
        const onExit = (code) => finish(new Error(`更新安装脚本提前退出（代码 ${code}），请检查更新日志`));
        const poll = setInterval(() => { try { if (fs.readFileSync(started, 'ascii').trim() === token) finish(); } catch {} }, 100);
        const timeout = setTimeout(() => finish(new Error('更新安装脚本未能启动，请检查更新日志')), 15000);
        child.once('error', onError); child.once('exit', onExit);
      });
    } catch (error) { try { child.kill(); } catch {} throw error; }
    try { fs.unlinkSync(started); } catch {}
    child.unref(); quitting = true; setTimeout(() => app.quit(), 100); return { installing: true };
  });
  ipcMain.handle('folder:choose', async () => { const result = await dialog.showOpenDialog(window, { properties: ['openDirectory', 'createDirectory'] }); return result.canceled ? '' : result.filePaths[0]; });
  ipcMain.handle('launcher:choose-file', async (_event, kind) => {
    if (!['exe', 'game'].includes(kind)) throw new Error('文件类型无效');
    const result = await dialog.showOpenDialog(window, { properties: ['openFile'], filters: [{ name: '启动器', extensions: ['exe'] }] });
    return result.canceled ? '' : result.filePaths[0];
  });
  ipcMain.handle('launcher:read-config', (_event, value) => readLauncherConfig({
    launcherExe: value.launcherExe,
    region: value.region,
    savedRoot: process.env.LOCALAPPDATA || path.join(require('node:os').homedir(), 'AppData', 'Local'),
  }));
  function launcherSettings(value) {
    const pathOnly = value.packageId === '__current__' || (Boolean(value.pathOnly) && !value.packageId);
    const item = value.packageId && !pathOnly ? required(data.packages, String(value.packageId), '包体') : null;
    if (!['cn', 'overseas'].includes(value.region)) throw new Error('请选择国服或海外服');
    const region = value.region;
    const launcherExe = String(value.launcherExe || '').trim();
    if (!path.isAbsolute(launcherExe) || path.extname(launcherExe).toLowerCase() !== '.exe') throw new Error('请选择启动器 EXE');
    const builtIn = launcherPresetFor(launcherExe);
    if (builtIn && builtIn.region !== region) throw new Error('启动器地区与预设路径不匹配');
    const requestedOfficialPath = String(value.officialGamePath || '').trim();
    const officialGamePath = requestedOfficialPath || (builtIn ? resolveOfficialGamePath(builtIn) : '');
    if (!item && !pathOnly && requestedOfficialPath && (!path.isAbsolute(requestedOfficialPath) || !fs.existsSync(path.join(requestedOfficialPath, region === 'cn' ? 'Calabiyau.exe' : 'Strinova.exe')))) throw new Error('所选官方包目录下未找到对应地区的游戏 EXE');
    if (!item && !officialGamePath && !pathOnly) throw new Error('请选择包体；当前没有检测到官方安装包');
    if (item) {
      if (!sourceType(item.folder)) throw new Error('包体目录已失效，请重新扫描');
      const expected = region === 'cn' ? 'calabiyau.exe' : 'strinova.exe';
      if (path.basename(targetExe(item)).toLowerCase() !== expected) throw new Error('包体游戏 EXE 与启动器地区不匹配');
    }
    const official = !item && !pathOnly;
    const serverId = official && (!value.serverId || value.serverId === 'current') ? 'disabled' : String(value.serverId || (value.pathOnly ? 'current' : region === 'cn' ? 'cn-advance' : 'overseas-experience'));
    const preset = serverPresets.find((entry) => entry.id === serverId);
    if (!['custom', 'current', 'disabled'].includes(serverId) && (!preset || preset.region !== region)) throw new Error('服务器预设与地区不匹配');
    const dirServer = ['current', 'disabled'].includes(serverId) ? '' : validateServer(value.dirServer || preset?.address);
    const dirVersion = ['current', 'disabled'].includes(serverId) ? '' : String(value.dirVersion || '').trim();
    if (!['current', 'disabled'].includes(serverId) && !/^\d+\.\d+\.\d+\.\d+$/.test(dirVersion)) throw new Error('DirServerVersion 需要四段数字版本号');
    const savedOfficialVersion = data.launchers.find((entry) => entry.id === value.id)?.officialVersion || '';
    const currentOfficialVersion = officialGamePath ? officialLauncherVersion(launcherExe, officialGamePath, false) : '';
    const officialVersion = currentOfficialVersion || String(value.officialVersion || savedOfficialVersion).trim() || (officialGamePath ? officialLauncherVersion(launcherExe, officialGamePath) : '');
    const launcherVersion = official ? officialVersion || String(value.launcherVersion || '').trim() : String(value.launcherVersion || '9.9.9.99').trim();
    if (official && launcherVersion === '9.9.9.99') throw new Error('无法确认官方启动器版本号；请填写官方原始版本号，不能使用 9.9.9.99');
    if (!pathOnly && !/^\d+\.\d+\.\d+\.\d+$/.test(launcherVersion)) throw new Error('启动器版本号需要四段数字');
    const name = String(value.name || preset?.name || '自定义启动器').trim();
    if (!name || name.length > 80) throw new Error('启动器名称需为 1 至 80 个字符');
    return { name, packageId: item?.id || '', pathOnly, region, launcherExe, officialGamePath, officialVersion, serverId, dirServer, dirVersion, launcherVersion };
  }
  ipcMain.handle('launcher:save', (_event, value) => {
    const existing = value.id ? required(data.launchers, value.id, '启动器') : null;
    const profile = { id: existing?.id || crypto.randomUUID(), ...launcherSettings(value) };
    applyLauncherSettings(profile);
    const index = data.launchers.findIndex((entry) => entry.id === profile.id);
    if (index < 0) data.launchers.push(profile); else data.launchers[index] = profile;
    saveData();
    log(`${profile.name}：包体和服务器配置已切换`, 'success');
    publishNow();
    return profile;
  });
  ipcMain.handle('launcher:remove', (_event, id) => {
    const profile = required(data.launchers, id, '启动器');
    data.launchers = data.launchers.filter((entry) => entry.id !== id);
    saveData();
    log(`${profile.name}：已从列表移除`);
    return { removed: true };
  });
  function applyLauncherSettings(profile) {
    const settings = launcherSettings(profile);
    const item = settings.packageId ? required(data.packages, settings.packageId, '包体') : null;
    const gameExe = settings.pathOnly ? currentGameExecutable(settings) : item ? targetExe(item) : path.join(settings.officialGamePath, settings.region === 'cn' ? 'Calabiyau.exe' : 'Strinova.exe');
    if (!settings.pathOnly && !item && !fs.existsSync(gameExe)) throw new Error(`官方包未安装在启动器目录：${gameExe}。请在设置中选择已存在的包体。`);
    const result = configureLauncher({ ...settings, gameExe, preserveGame: settings.pathOnly, preserveDns: settings.serverId === 'current', disableDns: settings.serverId === 'disabled', savedRoot: process.env.LOCALAPPDATA || path.join(require('node:os').homedir(), 'AppData', 'Local') });
    log(`${profile.name}：启动器已指向 ${item?.name || '官方包体'}；${settings.serverId === 'current' ? '保持当前服务器' : 'DirServer=' + settings.dirServer}`, 'success');
    return result;
  }
  function applyLauncher(id) { return applyLauncherSettings(required(data.launchers, id, '启动器')); }
  ipcMain.handle('launcher:configure', (_event, id) => applyLauncher(id));
  ipcMain.handle('launcher:disable-advance', (_event, region) => {
    const result = disableAdvance(region, process.env.LOCALAPPDATA || path.join(require('node:os').homedir(), 'AppData', 'Local'));
    log(result.changed ? '服务器 DnsConfig.ini 已重命名停用' : '未找到启用中的 DnsConfig.ini');
    return result;
  });
  ipcMain.handle('launcher:launch', async (_event, id) => {
    const profile = required(data.launchers, id, '启动器');
    const launcher = applyLauncher(id).launcher;
    if (!path.isAbsolute(launcher) || path.extname(launcher).toLowerCase() !== '.exe' || !fs.existsSync(launcher)) throw new Error('启动器 EXE 不存在，请检查预设路径');
    const result = await startLauncher(launcher, { openPath: (file) => shell.openPath(file) });
    log(result.requested ? '已向 Windows 提交启动器运行请求' : `启动器进程已打开，PID ${result.pid || '未知'}；游戏加载由官方启动器处理`, 'success');
    return result;
  });
  ipcMain.handle('scan:drives', () => localDrives());
  ipcMain.handle('scan:choose-folder', async () => {
    const result = await dialog.showOpenDialog(window, { properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths.length) return '';
    const folder = path.resolve(result.filePaths[0]);
    selectedScanFolders.add(folder.toLowerCase());
    return folder;
  });
  ipcMain.handle('scan:local', async (event, selectedRoots) => {
    if (scanController) throw new Error('已有扫描任务正在运行');
    const controller = new AbortController();
    scanController = controller;
    try {
      const available = await localDrives();
      const selected = Array.isArray(selectedRoots) ? selectedRoots : [available.find((root) => root.toLowerCase() === 'd:\\') || available[0]];
      const roots = [...new Set(selected.map((root) => path.resolve(String(root)).toLowerCase()))].map((root) => available.find((drive) => path.resolve(drive).toLowerCase() === root) || (selectedScanFolders.has(root) ? root : undefined));
      if (!roots.length || roots.some((root) => !root)) throw new Error('请选择可扫描的本地磁盘');
      const presets = [...builtInPresets(), ...data.presets.filter((item) => item.kind !== 'resource')];
      const result = await scanLocalWorkingCopies(roots, async (folder, sourceUrl) => {
        const url = sourceUrl || await workingCopyUrl(folder);
        return packageFromSvnUrl(url, presets) ? url : '';
      }, { signal: controller.signal, onProgress: (progress) => {
        if (!event.sender.isDestroyed()) event.sender.send('scan:progress', progress);
      } });
      return { ...result, found: result.found.map((item) => {
        const identity = packageFromSvnUrl(item.url, presets);
        const executable = identity.executable && fs.existsSync(path.join(item.folder, identity.executable)) ? identity.executable : item.executable || identity.executable;
        return { ...item, name: identity.name, category: identity.category, region: identity.region, executable, pullMode: recordedPullMode(item.folder, item.url), imported: data.packages.some((entry) => path.normalize(entry.folder).toLowerCase() === item.folder.toLowerCase()) };
      }) };
    } finally { scanController = null; }
  });
  ipcMain.handle('scan:resources', async (event, selectedRoots) => {
    if (scanController) throw new Error('已有扫描任务正在运行');
    const controller = new AbortController();
    scanController = controller;
    try {
      const available = await localDrives();
      const selected = Array.isArray(selectedRoots) ? selectedRoots : [available.find((root) => root.toLowerCase() === 'd:\\') || available[0]];
      const roots = [...new Set(selected.map((root) => path.resolve(String(root)).toLowerCase()))].map((root) => available.find((drive) => path.resolve(drive).toLowerCase() === root) || (selectedScanFolders.has(root) ? root : undefined));
      if (!roots.length || roots.some((root) => !root)) throw new Error('请选择可扫描的本地磁盘');
      const presets = [...builtInResourcePresets(), ...data.presets.filter((item) => item.kind === 'resource')];
      const result = await scanLocalWorkingCopies(roots, async (folder) => {
        if (!fs.existsSync(path.join(folder, '.svn'))) return '';
        const url = await workingCopyUrl(folder);
        return resourceFromSvnUrl(url, presets) ? url : '';
      }, { signal: controller.signal, onProgress: (progress) => {
        if (!event.sender.isDestroyed()) event.sender.send('scan:progress', progress);
      } });
      return { ...result, found: result.found.map((item) => ({
        ...item, ...resourceFromSvnUrl(item.url, presets), executable: '',
        imported: data.packages.some((entry) => path.normalize(entry.folder).toLowerCase() === item.folder.toLowerCase()),
      })) };
    } finally { scanController = null; }
  });
  ipcMain.handle('scan:cancel', () => { scanController?.abort(); return { canceling: Boolean(scanController) }; });
  ipcMain.handle('scan:import', async (_event, entries) => {
    if (!Array.isArray(entries)) throw new Error('导入数据无效');
    const folders = new Set();
    const presets = [...builtInPresets(), ...data.presets.filter((item) => item.kind !== 'resource')];
    const added = [];
    for (const value of entries) {
      const folder = absoluteFolder(value.folder);
      const kind = sourceType(folder);
      if (!kind) throw new Error(`${folder} 不是已识别的本地包体`);
      let url = '';
      if (kind === 'sync') {
        try { url = JSON.parse(fs.readFileSync(path.join(folder, '.WindowsNoEditorSync', 'state.json'), 'utf8')).url || ''; }
        catch { throw new Error(`${folder} 的同步状态文件无法读取`); }
      } else url = await workingCopyUrl(folder);
      const identity = packageFromSvnUrl(url, presets);
      if (!identity) throw new Error(`${folder} 的 SVN 地址不符合包体命名规则`);
      assertUniqueFolder(folder);
      if (folders.has(folder.toLowerCase())) throw new Error('扫描结果包含重复目录');
      folders.add(folder.toLowerCase());
      const pullMode = value.pullMode === undefined ? (kind === 'sync' ? 'unknown' : recordedPullMode(folder, url)) : value.pullMode;
      if (!['stable', 'quick', 'unknown'].includes(pullMode)) throw new Error('拉取方式无效');
      added.push({ id: crypto.randomUUID(), ...packageValues({ ...value, name: identity.name, category: identity.category, region: identity.region, url }, true), folder, autoUpdate: false, pullMode });
    }
    data.packages.push(...added);
    for (const item of added) {
      const key = pullHistoryKey(item.folder, item.url);
      if (item.pullMode === 'unknown') delete data.pullHistory[key];
      else data.pullHistory[key] = item.pullMode;
    }
    if (added.length) { saveData(); log(`已导入 ${added.length} 个本地包体`); for (const item of added) void refreshPackageMetadata(item); }
    return { count: added.length };
  });
  ipcMain.handle('scan:import-resources', async (_event, entries) => {
    if (!Array.isArray(entries)) throw new Error('导入数据无效');
    const presets = [...builtInResourcePresets(), ...data.presets.filter((item) => item.kind === 'resource')];
    const folders = new Set();
    const added = [];
    for (const value of entries) {
      const folder = absoluteFolder(value.folder);
      if (!fs.existsSync(path.join(folder, '.svn'))) throw new Error(`${folder} 不是 SVN 资源工作副本`);
      const url = await workingCopyUrl(folder);
      const identity = resourceFromSvnUrl(url, presets);
      if (!identity) throw new Error(`${folder} 的 SVN 地址不在资源预设中`);
      assertUniqueFolder(folder);
      if (folders.has(folder.toLowerCase())) throw new Error('扫描结果包含重复目录');
      folders.add(folder.toLowerCase());
      added.push({ id: crypto.randomUUID(), ...packageValues({ ...identity, kind: 'resource', url }, true), folder, autoUpdate: false, pullMode: 'stable' });
    }
    data.packages.push(...added);
    if (added.length) { saveData(); log(`已导入 ${added.length} 个本地资源`); for (const item of added) void refreshPackageMetadata(item); }
    return { count: added.length };
  });
  ipcMain.handle('private:save', (_event, environment, value) => {
    if (!privateEnvironments.includes(environment)) throw new Error('私服环境无效');
    const profile = { outerId: String(value?.outerId || ''), battleId: String(value?.battleId || '') };
    for (const [role, id] of [['outer', profile.outerId], ['battle', profile.battleId]]) {
      if (id && resourceRole(required(data.packages, id, '资源'), environment) !== role) throw new Error('请选择当前环境对应的资源');
    }
    data.privateProfiles[environment] = profile;
    saveData();
    privateLog(`${environment}私服资源关联已保存`);
    return profile;
  });
  ipcMain.handle('private:status', async () => {
    const portOpen = await checkPrivatePort();
    const changed = privateRuntime.portOpen !== portOpen || (!portOpen && privateRuntime.running);
    privateRuntime.portOpen = portOpen;
    if (!portOpen && privateRuntime.running) {
      privateRuntime.running = false;
      privateRuntime.environment = '';
    }
    if (changed) publish();
    return { ...privateRuntime };
  });
  ipcMain.handle('private:check', async (_event, environment) => {
    if (!privateEnvironments.includes(environment)) throw new Error('私服环境无效');
    const { outer, battle } = privateItems(environment);
    const results = await Promise.allSettled([outer, battle].filter(Boolean).map((item) => checkPackageUpdate(item.id)));
    return { checked: results.length, failed: results.filter((result) => result.status === 'rejected').length };
  });
  ipcMain.handle('private:update', async (_event, environment) => {
    if (!privateEnvironments.includes(environment)) throw new Error('私服环境无效');
    if (privateRuntime.starting || await checkPrivatePort()) throw new Error('请先关闭当前私服，再更新资源');
    const { outer, battle } = privateItems(environment);
    if (!outer || !battle) throw new Error('请先关联外围服和战斗服资源');
    const results = await Promise.allSettled([outer, battle].map((item) => updatePackage(item.id)));
    return { started: results.filter((result) => result.status === 'fulfilled' && result.value.started).length, failed: results.filter((result) => result.status === 'rejected').map((result) => result.reason.message) };
  });
  ipcMain.handle('private:start', async (_event, environment) => {
    if (!privateEnvironments.includes(environment)) throw new Error('私服环境无效');
    if (privateRuntime.starting) throw new Error('私服正在启动');
    if (await checkPrivatePort()) throw new Error('本机 20013 端口已有服务连接；请先确认当前私服，避免 start.bat 停止现有服务');
    const { outer, battle } = privateItems(environment);
    if (jobs.has(outer?.id) || jobs.has(battle?.id)) throw new Error('请等待资源更新完成后再启动私服');
    const files = resourceFiles(outer, battle);
    const changed = configureDsagent(files.config, files.executable);
    privateRuntime.environment = environment;
    privateRuntime.starting = true;
    privateRuntime.running = false;
    privateRuntime.error = '';
    privateRuntime.startedAt = new Date().toISOString();
    privateRuntime.portOpen = false;
    privateLog(`${environment}：${changed ? '已配置战斗服路径，' : ''}开始执行 bin\\start.bat`);
    const child = spawn('cmd.exe', ['/d', '/c', 'start.bat'], { cwd: path.dirname(files.start), windowsHide: true, detached: true, stdio: 'ignore' });
    child.once('error', (error) => { privateRuntime.starting = false; privateRuntime.error = error.message; privateLog(`${environment}：启动失败：${error.message}`); });
    child.once('exit', (code) => { if (code && !privateRuntime.portOpen) { privateRuntime.starting = false; privateRuntime.error = `start.bat 退出码 ${code}`; privateLog(`${environment}：${privateRuntime.error}`); } });
    child.unref();
    void (async () => {
      for (let attempt = 0; attempt < 15 && privateRuntime.starting; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (await checkPrivatePort()) { privateRuntime.portOpen = true; privateRuntime.starting = false; privateRuntime.running = true; privateLog(`${environment}：127.0.0.1:20013 已可连接`); return; }
      }
      if (privateRuntime.starting) { privateRuntime.starting = false; privateRuntime.error = '30 秒内未检测到 20013 端口，请查看外围服日志'; privateLog(`${environment}：${privateRuntime.error}`); }
    })();
    return { started: true };
  });
  ipcMain.handle('private:open-logs', async (_event, environment) => {
    if (!privateEnvironments.includes(environment)) throw new Error('私服环境无效');
    const { outer } = privateItems(environment);
    const folder = path.join(outer?.folder || '', 'bin', 'logs');
    if (!outer || !fs.existsSync(folder)) throw new Error('外围服日志目录不存在');
    return shell.openPath(folder);
  });
  ipcMain.handle('private:open-pipeline', async (_event, environment, role) => {
    const id = privatePipelines[environment]?.[role];
    if (!id) throw new Error('构建流水线无效');
    return shell.openExternal(`https://devops.uu.cc/console/pipeline/zpr/${id}/history`);
  });
  ipcMain.handle('folder:open', async (_event, id) => { const item = required(data.packages, id, '包'); if (!fs.existsSync(item.folder)) throw new Error('本地目录不存在'); return shell.openPath(item.folder); });
  ipcMain.handle('package:check-updates', (_event, kind) => checkPackageUpdates(kind));
  ipcMain.handle('package:save', async (_event, value) => {
    const existing = data.packages.find((entry) => entry.id === value.id);
    if (existing && jobs.has(existing.id)) throw new Error('请等待当前 SVN 任务结束后再编辑');
    if (existing && (existing.kind === 'resource') !== (value.kind === 'resource')) throw new Error('不能更改包体与资源的条目类型');
    const folder = absoluteFolder(value.folder);
    assertUniqueFolder(folder, existing?.id);
    let resourceUrl = '';
    if (value.kind === 'resource') {
      if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) throw new Error('请选择已存在的本地资源目录');
      if (fs.existsSync(path.join(folder, '.svn'))) {
        resourceUrl = await workingCopyUrl(folder);
        if (!resourceUrl) throw new Error('无法读取资源 SVN 地址，请检查工作副本或 svn.exe');
        if (value.url && normalizeSvnUrl(resourceUrl) !== normalizeSvnUrl(urlValue(value.url))) throw new Error('资源 SVN 地址与本地工作副本不一致');
      }
    }
    const pullMode = value.pullMode === undefined ? existing?.pullMode || 'unknown' : value.pullMode;
    if (!['stable', 'quick', 'unknown'].includes(pullMode)) throw new Error('拉取方式无效');
    const item = { ...existing, id: existing?.id || crypto.randomUUID(), ...packageValues(value.kind === 'resource' ? { ...value, url: resourceUrl, region: value.region || existing?.region } : { ...value, region: value.region || existing?.region }, true), folder, autoUpdate: Boolean(existing?.autoUpdate) && (value.kind !== 'resource' || Boolean(resourceUrl)), pullMode: value.kind === 'resource' ? resourceUrl ? 'stable' : 'unknown' : pullMode };
    if (value.pullMode !== undefined && item.url) {
      const key = pullHistoryKey(item.folder, item.url);
      if (pullMode === 'unknown') delete data.pullHistory[key];
      else data.pullHistory[key] = pullMode;
    }
    const index = data.packages.findIndex((entry) => entry.id === item.id);
    if (index < 0) data.packages.push(item); else data.packages[index] = item;
    saveData(); log(`${item.name}：配置已保存`); void refreshPackageMetadata(item); return item;
  });
  ipcMain.handle('package:auto-update', (_event, id, enabled) => {
    const item = required(data.packages, id, '包');
    if (enabled && !updatableSourceType(item)) throw new Error('本地资源没有可用的 SVN 工作副本，无法自动更新');
    item.autoUpdate = Boolean(enabled);
    saveData();
    if (item.autoUpdate) void autoUpdater.run().catch((error) => log(`自动检查更新失败：${error.message}`, 'error'));
    return { autoUpdate: item.autoUpdate };
  });
  ipcMain.handle('package:auto-update-all', (_event, enabled, kind = 'package') => {
    const items = data.packages.filter((item) => (item.kind === 'resource') === (kind === 'resource') && Boolean(updatableSourceType(item)));
    if (enabled && !items.length) throw new Error('没有可启用自动更新的本地包体');
    for (const item of items) item.autoUpdate = Boolean(enabled);
    saveData();
    log(`已${enabled ? '开启' : '关闭'} ${items.length} 个${kind === 'resource' ? '资源' : '本地包体'}的自动更新`);
    if (enabled) void autoUpdater.run().catch((error) => log(`自动检查更新失败：${error.message}`, 'error'));
    return { count: items.length, autoUpdate: Boolean(enabled) };
  });
  ipcMain.handle('package:remove', (_event, id) => { if (jobs.has(id)) throw new Error('请先取消该包的 SVN 任务'); const item = required(data.packages, id, '包'); data.packages = data.packages.filter((entry) => entry.id !== id); packageMetadata.delete(id); saveData(); log(`${item.name}：已从列表移除`); });
  ipcMain.handle('package:pin', (_event, id) => { const item = required(data.packages, id, '包'); item.pinned = !item.pinned; saveData(); return { pinned: item.pinned }; });
  ipcMain.handle('package:reorder', (_event, sourceId, targetId, after) => {
    if (sourceId === targetId) return { moved: false };
    const sourceIndex = data.packages.findIndex((item) => item.id === sourceId);
    const target = required(data.packages, targetId, '目标包');
    if (sourceIndex < 0) throw new Error('包不存在');
    if ((data.packages[sourceIndex].kind === 'resource') !== (target.kind === 'resource')) throw new Error('包体与资源不能混合排序');
    const [item] = data.packages.splice(sourceIndex, 1);
    item.pinned = Boolean(target.pinned);
    data.packages.splice(data.packages.findIndex((entry) => entry.id === targetId) + (after ? 1 : 0), 0, item);
    const order = data.packages.map((entry) => entry.id);
    if (item.kind !== 'resource') {
      downloadQueue.sortByKeys(order);
      autoUpdater.sortByPriority();
    }
    downloadQueue.entries.forEach(({ key, priority }) => { const job = jobs.get(key); if (job?.state === 'queued') job.priority = priority; });
    saveData(); return { moved: true };
  });
  ipcMain.handle('preset:save', (_event, value) => {
    const existing = data.presets.find((entry) => entry.id === value.id);
    if (existing && (existing.kind === 'resource') !== (value.kind === 'resource')) throw new Error('不能更改预设的包体或资源类型');
    const savedUrl = value.url ? urlValue(value.url) : '';
    const preset = { id: existing?.id || crypto.randomUUID(), ...packageValues({ ...value, region: value.region || existing?.region }), url: savedUrl, folder: value.folder ? absoluteFolder(value.folder) : '', ...(savedUrl ? {} : { pending: true }) };
    const index = data.presets.findIndex((entry) => entry.id === preset.id);
    if (index < 0) data.presets.push(preset); else data.presets[index] = preset;
    saveData(); log(`${preset.name}：预设已保存`); return preset;
  });
  ipcMain.handle('preset:remove', (_event, id) => { required(data.presets, id, '预设'); data.presets = data.presets.filter((entry) => entry.id !== id); saveData(); log('预设已移除'); });
  ipcMain.handle('preset:checkout', (_event, id, folder, pullMode) => {
    const preset = required(data.presets, id, '预设');
    if (preset.pending || !preset.url) throw new Error(`${preset.name} 尚未填写 SVN 地址，请先在包体管理中编辑预设`);
    return beginCheckout({ ...preset, folder }, pullMode);
  });
  ipcMain.handle('presets:checkout', (_event, ids, parentFolder, pullMode) => {
    const parent = absoluteFolder(parentFolder);
    const unique = [...new Set(Array.isArray(ids) ? ids : [])];
    if (!unique.length) throw new Error('请先选择要拉取的包体');
    const presets = unique.map((id) => required(data.presets, id, '预设'));
    if (presets.some((preset) => (preset.kind === 'resource') !== (presets[0].kind === 'resource'))) throw new Error('包体与资源必须分别拉取');
    const pending = presets.filter((preset) => preset.pending || !preset.url);
    if (pending.length) throw new Error(`${pending.map((preset) => preset.name).join('、')} 尚未填写 SVN 地址，请先在包体管理中编辑预设`);
    const targets = presets.map((preset) => ({ preset, folder: preset.kind === 'resource'
      ? resourceCheckoutFolder(parent, preset) : checkoutFolder(parent, preset) }));
    const seen = new Set();
    for (const { folder } of targets) {
      const key = path.normalize(folder).toLowerCase();
      if (seen.has(key)) throw new Error(`多个预设使用同一拉取目录：${folder}；请分别拉取或修改预设名称`);
      seen.add(key);
      assertUniqueFolder(folder);
      if (fs.existsSync(folder) && fs.readdirSync(folder).length) throw new Error(`拉取目录已存在且非空：${folder}；请选择其他父目录，已有资源请使用更新`);
    }
    const started = [];
    for (const { preset, folder } of targets) {
      started.push({ name: preset.name, ...beginCheckout({ ...preset, folder }, pullMode) });
    }
    log(`已开始批量拉取 ${started.length} 个${presets[0].kind === 'resource' ? '资源' : '包体'}`);
    return { count: started.length, started };
  });
  ipcMain.handle('custom:checkout', (_event, value, pullMode) => beginCheckout(value, pullMode));
  ipcMain.handle('account:save', (_event, value) => {
    const username = String(value.username || '').trim();
    if (!username) throw new Error('请填写用户名');
    const existing = data.accounts.find((entry) => entry.id === value.id);
    let secret = existing?.secret || '';
    if (value.password) { if (!safeStorage.isEncryptionAvailable()) throw new Error('系统加密不可用，无法保存密码'); secret = safeStorage.encryptString(String(value.password)).toString('base64'); }
    if (!secret) throw new Error('请填写密码');
    const account = { id: existing?.id || crypto.randomUUID(), username, secret };
    const index = data.accounts.findIndex((entry) => entry.id === account.id);
    if (index < 0) data.accounts.push(account); else data.accounts[index] = account;
    saveData(); log(`${username}：账号已保存`); return { id: account.id };
  });
  ipcMain.handle('account:remove', (_event, id) => { required(data.accounts, id, '账号'); data.accounts = data.accounts.filter((entry) => entry.id !== id); saveData(); log('账号已移除'); });
  ipcMain.handle('account:password', (_event, id) => { const account = required(data.accounts, id, '账号'); return account.secret ? safeStorage.decryptString(Buffer.from(account.secret, 'base64')) : ''; });
  ipcMain.handle('svn:checkout', (_event, id) => ({ started: runSvn(id, 'checkout').started }));
  ipcMain.handle('svn:update', async (_event, id) => { const result = await updatePackage(id); return { started: result.started, current: result.current }; });
  ipcMain.handle('svn:repair', (_event, id) => ({ started: runSvn(id, 'repair').started }));
  ipcMain.handle('svn:rollback', (_event, id, revision) => ({ started: executeSvn(id, 'rollback', revision).started }));
  ipcMain.handle('svn:cleanup', async (_event, id) => {
    const task = runSvn(id, 'cleanup');
    const result = await task.completion;
    if (!result.success && !preemptingUpdates.has(id)) throw new Error(result.message);
    if (result.success && !result.incomplete) void checkPackageUpdate(id).catch(() => {});
    return { started: true, ...result };
  });
  ipcMain.handle('svn:cancel', (_event, id) => { const job = jobs.get(id); if (job) { const transfer = transfers.find((entry) => entry.packageId === id && entry.state === 'running'); if (transfer) transfer.state = 'canceling'; job.child.kill(); log('已请求取消 SVN 任务'); return { canceled: true }; } return { canceled: autoUpdater.cancel(id) }; });
  ipcMain.handle('transfer:log', async (_event, id) => {
    const transfer = transfers.find((entry) => entry.id === id);
    if (!transfer) throw new Error('未找到该历史记录');
    const file = transferLogFile(id);
    if (fs.existsSync(file)) return fs.promises.readFile(file, 'utf8');
    const events = transfer.events || [];
    return `${events.length >= 120 ? '旧记录仅保留最近的部分输出\n' : ''}${events.map((entry) => `${entry.time || ''} ${entry.message}`).join('\n')}`;
  });
  const preemptingUpdates = new Set();
  function makeRoomForPriority(ids) {
    const needed = Math.min(2, ids.filter((id) => downloadQueue.order.includes(id)).length) - (2 - downloadQueue.active);
    if (needed <= 0) return [];
    const victims = [...jobs.values()].filter((job) => {
      const item = data.packages.find((entry) => entry.id === job.id);
      const resumable = ['update', 'cleanup'].includes(job.action) || (job.action === 'checkout' && item && sourceType(item.folder) === 'svn');
      return job.state === 'running' && resumable && item?.kind !== 'resource' && transfers.some((entry) => entry.packageId === job.id && entry.state === 'running') && !ids.includes(job.id) && !preemptingUpdates.has(job.id) && job.child?.kill && job.completion;
    }).sort((a, b) => data.packages.findIndex((item) => item.id === b.id) - data.packages.findIndex((item) => item.id === a.id)).slice(0, needed);
    for (const victim of victims) {
      preemptingUpdates.add(victim.id);
      const transfer = transfers.find((item) => item.packageId === victim.id && item.state === 'running');
      if (transfer) transfer.state = 'canceling';
      victim.child.kill();
      log(`${data.packages.find((item) => item.id === victim.id)?.name || victim.id}：为提前更新让出处理位置，之后排队继续`);
      void victim.completion.then(async (result) => {
        preemptingUpdates.delete(victim.id);
        if (result?.success || !data.packages.some((item) => item.id === victim.id) || jobs.has(victim.id)) return;
        try {
          if (victim.action === 'cleanup') { runSvn(victim.id, 'cleanup', 'stable', Number.MAX_SAFE_INTEGER); return; }
          if (victim.action === 'checkout') {
            const cleanup = await runSvn(victim.id, 'cleanup', 'stable', Number.MAX_SAFE_INTEGER).completion;
            if (!cleanup.success) throw new Error(cleanup.message);
            await updatePackage(victim.id, Number.MAX_SAFE_INTEGER);
            return;
          }
          try { await updatePackage(victim.id, Number.MAX_SAFE_INTEGER); }
          catch (error) {
            if (!updateChecks.get(victim.id)?.cleanupRequired) throw error;
            const cleanup = await runSvn(victim.id, 'cleanup', 'stable', Number.MAX_SAFE_INTEGER).completion;
            if (!cleanup.success) throw new Error(cleanup.message);
            await updatePackage(victim.id, Number.MAX_SAFE_INTEGER);
          }
        }
        catch (error) { log(`${victim.id}：让位后继续更新失败：${error.message}`, 'error'); }
      });
    }
    return victims.map((job) => job.id);
  }
  async function ensureQueued(id) {
    if (jobs.has(id)) return;
    const item = data.packages.find((entry) => entry.id === id);
    if (!item || !['available', 'queued', 'incomplete'].includes(pendingUpdates.has(id) ? 'queued' : updateChecks.get(id)?.state)) return;
    if (pendingUpdates.has(id)) autoUpdater.cancel(id);
    const result = await updatePackage(id);
    if (!result.started && !jobs.has(id)) throw new Error(`${item.name} 暂无可排队的更新`);
  }
  ipcMain.handle('queue:prioritize', async (_event, ids) => {
    const targets = [...new Set(Array.isArray(ids) ? ids : [])];
    downloadQueue.pause(); resourceDownloadQueue.pause();
    let moved;
    let preempted = [];
    try {
      for (const id of targets) await ensureQueued(id);
      moved = [...downloadQueue.prioritize(targets), ...resourceDownloadQueue.prioritize(targets)];
      if (moved.length) preempted = makeRoomForPriority(targets);
    } finally { downloadQueue.resume(); resourceDownloadQueue.resume(); }
    if (moved.length) {
      [...downloadQueue.entries, ...resourceDownloadQueue.entries].forEach(({ key, priority }) => { const job = jobs.get(key); if (job?.state === 'queued') { job.priority = priority; if (moved.includes(key)) job.prioritized = true; } });
      log(`已将 ${moved.length} 个排队任务提前`); schedulePublish();
    }
    return { moved, preempted };
  });
  ipcMain.handle('queue:reorder', async (_event, sourceId, targetId, after) => {
    const fullOrder = () => [...downloadQueue.order, ...resourceDownloadQueue.order];
    if (sourceId === targetId) return { order: fullOrder() };
    const sourceIndex = data.packages.findIndex((item) => item.id === sourceId);
    const sourceItem = data.packages[sourceIndex];
    if (!sourceItem || !data.packages.some((item) => item.id === targetId && (item.kind === 'resource') === (sourceItem.kind === 'resource'))) return { order: fullOrder() };
    const queue = sourceItem.kind === 'resource' ? resourceDownloadQueue : downloadQueue;
    queue.pause();
    try {
      await ensureQueued(sourceId);
      await ensureQueued(targetId);
      const [source] = data.packages.splice(sourceIndex, 1);
      data.packages.splice(data.packages.findIndex((item) => item.id === targetId) + Number(Boolean(after)), 0, source);
      queue.sortByKeys(data.packages.filter((item) => (item.kind === 'resource') === (sourceItem.kind === 'resource')).map((item) => item.id));
      if (sourceItem.kind !== 'resource') autoUpdater.sortByPriority();
      queue.entries.forEach(({ key, priority }) => { const job = jobs.get(key); if (job?.state === 'queued') job.priority = priority; });
      saveData();
      return { order: fullOrder() };
    } finally { queue.resume(); }
  });
  function positionInstanceWindow(item, instance, slot, account) {
    const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', externalScript('position-window.ps1'), '-TargetPid', String(instance.pid)];
    if (slot) args.push('-Index', String(slot.index), '-Count', String(slot.count), '-Width', String(slot.width), '-Height', String(slot.height), '-WorkX', String(slot.x), '-WorkY', String(slot.y), '-WorkWidth', String(slot.workWidth), '-WorkHeight', String(slot.workHeight));
    else args.push('-SkipPosition');
    if (account?.secret) args.push('-FillLogin');
    return new Promise((resolve) => {
      const helper = spawn('powershell.exe', args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      const timeout = setTimeout(() => helper.kill(), 95000);
      const output = [];
      helper.stdout.on('data', (chunk) => output.push(chunk));
      helper.stderr.on('data', (chunk) => output.push(chunk));
      helper.on('error', (error) => output.push(Buffer.from(error.message)));
      if (account?.secret) {
        const password = safeStorage.decryptString(Buffer.from(account.secret, 'base64'));
        helper.stdin.end(JSON.stringify({ username: account.username, password }) + '\n');
      }
      helper.on('close', (code) => {
        clearTimeout(timeout);
        const rawStatus = Buffer.concat(output).toString('utf8').trim();
        const windowPid = Number(rawStatus.match(/(?:^|\r?\n)WINDOW_PID=(\d+)/)?.[1]);
        instance.windowStatus = rawStatus.replace(/(?:^|\r?\n)(?:WINDOW_PID=\d+|LOGIN_CONFIRMED=1|LOGIN_ATTEMPTED=1)/g, '').trim() || (code ? '窗口调整失败' : '窗口已调整');
        if (windowPid) {
          try { claimWindowProcess([...instances.values()], instance, windowPid); }
          catch (error) { instance.windowStatus = error.message; instance.state = 'failed'; }
        }
        if (account) instance.loginInputApplied = Boolean(account.secret && code === 0 && rawStatus.includes('LOGIN_CONFIRMED=1') && instance.state === 'running');
        log(`${item.name}：实例 ${instance.pid} ${instance.windowStatus}`, code ? 'error' : 'info');
        schedulePublish();
        resolve();
      });
    });
  }

  async function startInstance(item, executable, accountId, slot = null, saveFolder = '') {
    const account = accountId ? required(data.accounts, accountId, '账号') : null;
    const env = { ...process.env };
    if (account) { env[item.envUser] = account.username; env[item.envPassword] = account.secret ? safeStorage.decryptString(Buffer.from(account.secret, 'base64')) : ''; }
    if (saveFolder) {
      if ([...instances.values()].some((running) => running.saveFolder === saveFolder && ['running', 'stopping'].includes(running.state))) {
        throw new Error('该窗口编号已有运行中的游戏，请更换起始编号或先关闭原实例');
      }
      prepareGameWindowSettings(saveFolder, slot);
      env.PACKAGE_LAUNCHER_SAVE_DIR = saveFolder;
    }
    const child = spawn(executable, slot ? windowLaunchArgs(slot, saveFolder) : [], { cwd: path.dirname(executable), env, detached: true, windowsHide: false, stdio: 'ignore' });
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    const instance = { id: crypto.randomUUID(), packageId: item.id, packageName: item.name, accountName: account?.username || '未指定', loginInputApplied: account ? false : null, windowNumber: slot?.number || null, saveFolder, launcherPid: child.pid || null, pid: child.pid || null, startedAt: new Date().toISOString(), state: 'running', windowStatus: slot ? '正在调整窗口…' : account ? '正在填写登录信息…' : '' };
    instances.set(instance.id, instance);
    child.on('error', (error) => { instance.state = 'failed'; log(`${item.name}：启动失败 ${error.message}`, 'error'); });
    child.on('exit', (code) => { launcherExited(instance); log(`${item.name}：启动进程 ${instance.launcherPid} 已退出 (${code})`); schedulePublish(); });
    child.unref(); log(`${item.name}：已启动实例 ${instance.pid || ''}${account ? `，账号 ${account.username}` : ''}`, 'success');
    return instance;
  }
  async function updateBeforeLaunch(item) {
    const activeJob = jobs.get(item.id);
    if (activeJob) {
      if (!activeJob.completion) throw new Error('包体任务正在启动，请稍后重试');
      const result = await activeJob.completion;
      if (!result.success) throw new Error(`包体任务未完成，未启动：${result.message}`);
      if (activeJob.action === 'update') return;
    }
    if (!item.autoUpdate) return;
    const task = await updatePackage(item.id);
    if (task.completion) {
      const result = await task.completion;
      if (!result.success) throw new Error(`自动更新失败，未启动：${result.message}`);
    }
  }
  ipcMain.handle('process:launch', (_event, packageId, accountId) => withLaunching(packageId, async () => {
    const item = required(data.packages, packageId, '包');
    const selectedId = accountId || data.accounts[0]?.id || '';
    if (selectedId) {
      const account = required(data.accounts, selectedId, '账号');
      if (!account.secret) throw new Error(`账号 ${account.username} 尚未保存密码`);
    }
    await updateBeforeLaunch(item);
    return withLaunchReservation(packageId, async () => {
      const instance = await startInstance(item, targetExe(item), selectedId);
      if (selectedId) {
        instance.windowReady = positionInstanceWindow(item, instance, null, required(data.accounts, selectedId, '账号'));
        await instance.windowReady;
      }
      await discoverPackageProcesses();
      const { windowReady, ...plain } = instance;
      return plain;
    });
  }));
  ipcMain.handle('process:multi-launch', (_event, packageId, value) => withLaunching(packageId, async () => {
    const plan = validateLaunchPlan(value);
    const item = required(data.packages, packageId, '包');
    plan.accounts.forEach((id) => {
      const account = required(data.accounts, id, '账号');
      if (!account.secret) throw new Error(`账号 ${account.username} 尚未保存密码`);
    });
    await updateBeforeLaunch(item);
    return withLaunchReservation(packageId, async () => {
      const executable = targetExe(item);
      const workArea = screen.getPrimaryDisplay().workArea;
      const results = [];
      const pending = [];
      for (let index = 0; index < plan.count; index++) {
        try {
          const bounds = windowSlot(workArea, index, plan.count, plan.custom, plan.width, plan.height);
          const number = plan.startNumber + index;
          const accountId = plan.accounts[index] || '';
          const saveFolder = multiLaunchSaveFolder(app.getPath('userData'), item.id, number, accountId, plan.separateSaves);
          const slot = { ...bounds, index, number, count: plan.count, workWidth: workArea.width, workHeight: workArea.height };
          const instance = await startInstance(item, executable, accountId, slot, saveFolder);
          pending.push({ index, instance, slot, accountId });
          results[index] = null;
        } catch (error) {
          results[index] = { ok: false, index, message: error.message };
          log(`${item.name}：第 ${index + 1} 个实例启动失败 ${error.message}`, 'error');
        }
      }
      await discoverPackageProcesses();
      // Return as soon as the game processes have launched. Window discovery and
      // coordinate based login input can take a while, so finish those serially
      // in the background to avoid competing for foreground focus.
      let windowReady = Promise.resolve();
      for (const { index, instance, slot, accountId } of pending) {
        const account = accountId ? required(data.accounts, accountId, '账号') : null;
        instance.windowStatus = account ? '等待填写登录信息…' : '等待识别游戏窗口…';
        instance.windowReady = windowReady = windowReady.then(() => positionInstanceWindow(item, instance, slot, account));
        void instance.windowReady.then(async () => {
          delete instance.windowReady;
          const { windowReady: _ready, ...plain } = instance;
          results[index] = { ok: instance.state === 'running', instance: plain, ...(['failed', 'exited'].includes(instance.state) ? { message: instance.windowStatus || '程序已退出' } : {}) };
          publishNow();
          if (instance.state === 'failed' || instance.state === 'exited') log(`${item.name}：第 ${index + 1} 个实例未能完成窗口初始化：${instance.windowStatus || '程序已退出'}`, 'error');
        }).catch((error) => {
          delete instance.windowReady;
          instance.windowStatus = `窗口初始化失败：${error.message}`;
          instance.loginInputApplied = account ? false : null;
          results[index] = { ok: false, index, instance: { ...instance }, message: instance.windowStatus };
          log(`${item.name}：第 ${index + 1} 个实例窗口初始化失败：${error.message}`, 'error');
          publishNow();
        });
      }
      return results.map((entry, index) => {
        if (entry) return entry;
        const launched = pending.find((candidate) => candidate.index === index)?.instance;
        if (!launched) return { ok: false, index, message: '实例未能启动' };
        const { windowReady: _ready, ...plain } = launched;
        return { ok: launched.state === 'running', instance: plain };
      });
    });
  }));
  ipcMain.handle('process:focus', async (_event, instanceId) => {
    await discoverPackageProcesses();
    const instance = required([...instances.values()], instanceId, '实例');
    if (instance.state !== 'running') { publishNow(); throw new Error('实例已退出，运行状态已刷新'); }
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', externalScript('focus-window.ps1'), '-TargetPid', String(instance.pid)], { windowsHide: true, encoding: 'utf8' });
    if (result.status) throw new Error((result.stdout || result.stderr || '无法切换到该窗口').trim());
    return { focused: true };
  });
  ipcMain.handle('process:stop', async (_event, instanceId) => {
    const instance = required([...instances.values()], instanceId, '实例');
    if (instance.state !== 'running') {
      await discoverPackageProcesses();
      publishNow();
      return { stopped: true, alreadyExited: true };
    }
    await discoverPackageProcesses();
    if (instance.state !== 'running') {
      publishNow();
      return { stopped: true, alreadyExited: true };
    }
    instance.state = 'stopping';
    schedulePublish();
    try {
      const result = await stopProcessTree(instance.pid);
      if (instance.launcherPid && instance.launcherPid !== instance.pid && await isProcessRunning(instance.launcherPid)) await stopProcessTree(instance.launcherPid);
      instance.state = 'exited';
      log(`${instance.packageName}：已关闭进程 ${instance.pid}${result.alreadyExited ? '（进程已退出）' : ''}`);
      publishNow();
      return result;
    } catch (error) {
      if (instance.state === 'stopping') instance.state = 'running';
      await discoverPackageProcesses();
      if (instance.state === 'exited') { publishNow(); return { stopped: true, alreadyExited: true }; }
      log(`${instance.packageName}：关闭进程 ${instance.pid} 失败：${error.message}`, 'error');
      throw error;
    }
  });
}
function focusMainWindow() {
  if (!window || window.isDestroyed()) return false;
  if (window.isMinimized()) window.restore();
  if (!window.isVisible()) window.show();
  window.focus();
  window.moveTop();
  return true;
}

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!focusMainWindow()) secondLaunchPending = true;
  });
}

if (hasSingleInstanceLock) app.whenReady().then(() => {
  app.setAppUserModelId('local.package.launcher.demo');
  trace('ready');
  try { data = readData(); transfers.push(...data.transferHistory); } catch (error) { dialog.showErrorBox('配置读取失败', `${error.message}\n文件未被修改：${filename()}`); app.quit(); return; }
  if (data.otaHostEnabled && data.otaUrl) {
    try { otaHost = createOtaHost({ address: data.otaUrl, directory: path.join(app.getPath('userData'), 'ota-published') }); void otaHost.start().then(() => { otaHostError = ''; publish(); }).catch((error) => { otaHostError = error.message; publish(); }); }
    catch (error) { data.otaHostEnabled = false; otaHostError = error.message; saveData(); }
  }
  const otaHostRecovery = setInterval(() => {
    if (!data.otaHostEnabled || !otaHost || otaHost.status === 'running') return;
    void otaHost.start().then(() => { otaHostError = ''; publish(); }).catch((error) => { otaHostError = error.message; publish(); });
  }, 60_000);
  otaHostRecovery.unref();
  trace('data loaded');
  if (launcherPresetsAdded || resourcePresetsAdded || otaDefaultAdded || interruptedTransfersRecovered || packageRegionsRepaired) saveData();
  locateSvn(); register();
  void discoverPackageProcesses();
  const processDiscovery = setInterval(() => { void discoverPackageProcesses(); }, 5000);
  processDiscovery.unref();
  trace('ipc registered');
  const fitWindowToDisplay = (force = false) => {
    if (smoke || !window || window.isDestroyed()) return;
    const area = screen.getDisplayMatching(window.getBounds()).workArea;
    const bounds = window.getBounds();
    const outside = bounds.x < area.x || bounds.y < area.y || bounds.x + bounds.width > area.x + area.width || bounds.y + bounds.height > area.y + area.height;
    if (!force && !outside) return;
    const width = Math.min(1540, Math.max(640, area.width - 16), Math.max(820, Math.round(area.width * 0.92)));
    const height = Math.min(920, Math.max(480, area.height - 16), Math.max(560, Math.round(area.height * 0.9)));
    window.setBounds({
      x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - width)),
      y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)),
      width,
      height
    });
  };
  for (const event of ['display-metrics-changed', 'display-added', 'display-removed']) screen.on(event, () => fitWindowToDisplay());
  window = new BrowserWindow({ width: 1540, height: 920, minWidth: 820, minHeight: 560, show: false, frame: false, titleBarStyle: 'hidden', backgroundColor: '#ffffff', icon: path.join(__dirname, '..', 'build', 'icon.ico'), webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  fitWindowToDisplay(true);
  trace('window created');
  window.setMenuBarVisibility(false);
  if (!tray) { tray = new Tray(path.join(__dirname, '..', 'build', 'icon.ico')); tray.setToolTip('PackageHub'); tray.setContextMenu(Menu.buildFromTemplate([{ label: '显示主窗口', click: () => { window.show(); window.focus(); } }, { label: '退出', click: () => { quitting = true; app.quit(); } }])); tray.on('click', () => { window.show(); window.focus(); }); }
  window.once('ready-to-show', () => { trace('ready-to-show'); if (!smoke) { window.center(); window.show(); window.focus(); if (secondLaunchPending) { secondLaunchPending = false; focusMainWindow(); } trace('shown'); setTimeout(() => { void refreshAllPackageMetadata(); applyAppSettings({ startup: true }); }, 1500); } });
  window.on('close', (event) => { if (!quitting && publicSettings().closeToTray) { event.preventDefault(); window.hide(); } });
  window.on('closed', () => { autoUpdater.stop(); trace('window closed'); });
  window.webContents.on('did-fail-load', (_event, code, description) => dialog.showErrorBox('界面加载失败', `${description} (${code})`));
  window.loadFile(path.join(__dirname, '..', 'ui', 'index.html')).then(async () => {
    trace('file loaded');
    const token = process.argv.find((arg) => /^--ota-restart-token=[0-9a-f-]{36}$/i.test(arg))?.split('=')[1];
    if (!token || smoke) return;
    const ready = await window.webContents.executeJavaScript('new Promise(resolve => { let remaining = 100; const timer = setInterval(() => { if (document.querySelector(".shell") || --remaining === 0) { clearInterval(timer); resolve(Boolean(document.querySelector(".shell"))); } }, 100); })');
    if (ready) { const updates = path.join(app.getPath('userData'), 'updates'); fs.mkdirSync(updates, { recursive: true }); fs.writeFileSync(path.join(updates, `restart-${token}.ok`), app.getVersion()); }
  }).catch((error) => { trace(`load error ${error.message}`); dialog.showErrorBox('界面加载失败', error.message); });
  if (smoke) window.webContents.once('did-finish-load', async () => {
    try {
      if (!fs.existsSync(externalScript('svn-metadata.ps1')) || !fs.existsSync(externalScript('position-window.ps1'))) throw new Error('外部 PowerShell 脚本缺失');
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (process.argv.includes('--smoke-cleanup-check')) {
        if (!svnPath) throw new Error('清理测试需要 svn.exe');
        const testRoot = path.resolve('local-artifacts', 'svn-smoke');
        fs.mkdirSync(testRoot, { recursive: true });
        const root = fs.mkdtempSync(path.join(testRoot, '.tmp-cleanup-ui-'));
        try {
          const run = (exe, args) => {
            const result = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true, timeout: 15000 });
            if (result.status !== 0) throw new Error(result.stderr || result.error?.message || result.stdout);
          };
          const repository = path.join(root, 'repository');
          const target = path.join(root, 'target');
          run(path.join(path.dirname(svnPath), 'svnadmin.exe'), ['create', repository]);
          const url = pathToFileURL(repository).href;
          run(svnPath, ['mkdir', `${url}/trunk`, `${url}/external`, '-m', 'initial']);
          fs.mkdirSync(target);
          run(svnPath, ['checkout', `${url}/trunk`, target]);
          run(svnPath, ['propset', 'svn:externals', `${url}/external dependencies`, target]);
          run(svnPath, ['commit', target, '-m', 'external']);
          run(svnPath, ['update', target]);
          const { DatabaseSync } = require('node:sqlite');
          for (const folder of [target, path.join(target, 'dependencies')]) {
            const db = new DatabaseSync(path.join(folder, '.svn', 'wc.db'));
            const wcId = db.prepare('SELECT id FROM WCROOT LIMIT 1').get().id;
            db.prepare('INSERT INTO WC_LOCK(wc_id,local_dir_relpath,locked_levels) VALUES(?,?,?)').run(wcId, '', -1);
            db.close();
          }
          fs.writeFileSync(path.join(target, 'local.ini'), 'preserve settings');
          data.packages = [{ id: 'cleanup-fixture', name: '清理测试包', folder: target, url: `${url}/trunk`, autoUpdate: false }];
          data.settings = normalizeSettings({ theme: process.argv.includes('--smoke-theme=dark') ? 'dark' : 'light', autoCheck: false });
          await checkPackageUpdate('cleanup-fixture');
          const result = await window.webContents.executeJavaScript(`(async () => {
            state = await window.packageApp.load(); page = 'packages'; render();
            const wait = async (condition) => { for (let n = 0; n < 200; n++) { if (condition()) return; await new Promise((resolve) => setTimeout(resolve, 25)); } throw new Error('清理交互超时'); };
            const button = document.querySelector('[data-act="cleanup"][data-id="cleanup-fixture"]');
            if (!button) throw new Error('缺少 SVN 清理按钮');
            button.click();
            const immediate = Boolean(document.querySelector('.package-state-row .cleanup-running .download-ring'));
            const noRepeat = !document.querySelector('.package-row [data-act="cleanup"]');
            contextMenu = { id: 'cleanup-fixture', x: 300, y: 200 }; render();
            const busyMenuDisabled = document.querySelector('.package-context [data-act="cleanup"]').disabled;
            contextMenu = null; render();
            await wait(() => document.querySelector('.toast-message')?.textContent.includes('SVN 清理完成') && !pendingCleanups.size);
            const completed = Boolean(document.querySelector('.cleanup-done')) && !document.querySelector('.cleanup-running');
            return { immediate, noRepeat, busyMenuDisabled, completed };
          })()`);
          for (const folder of [target, path.join(target, 'dependencies')]) {
            const status = spawnSync(svnPath, ['status', '--xml', '--verbose', '--', folder], { encoding: 'utf8', windowsHide: true });
            if (status.status !== 0 || parseSvnStatus(status.stdout).cleanupRequired) throw new Error('清理后仍存在工作副本锁');
          }
          result.externalsUnlocked = true;
          result.localFilesPreserved = fs.readFileSync(path.join(target, 'local.ini'), 'utf8') === 'preserve settings';
          const invalid = path.join(root, 'invalid');
          fs.mkdirSync(path.join(invalid, '.svn'), { recursive: true });
          data.packages = [{ id: 'invalid', name: '失败测试包', folder: invalid }];
          updateChecks.set('invalid', { state: 'cleanup', cleanupRequired: true });
          result.failureReported = await window.webContents.executeJavaScript(`(async () => {
            document.querySelector('.toast')?.remove();
            state = await window.packageApp.load(); render();
            contextMenu = { id: 'invalid', x: 300, y: 200 }; render();
            document.querySelector('.package-context [data-act="cleanup"][data-id="invalid"]').click();
            for (let n = 0; n < 200; n++) {
              if (!pendingCleanups.size && document.querySelector('.toast.error')) return document.querySelector('.toast-message').textContent.includes('E155007') && Boolean(document.querySelector('.package-row [data-act="cleanup"]')) && !document.querySelector('.cleanup-running');
              await new Promise((resolve) => setTimeout(resolve, 25));
            }
            return false;
          })()`);
          if (!Object.values(result).every(Boolean)) throw new Error('SVN 清理交互失败：' + JSON.stringify(result));
          console.log('SVN cleanup UI: ' + JSON.stringify(result));
        } finally {
          if (path.resolve(root).startsWith(testRoot + path.sep) && !jobs.size) fs.rmSync(root, { recursive: true, force: true });
        }
        app.exit(0);
        return;
      }
      if (process.argv.includes('--smoke-auto-update-check') || process.argv.includes('--smoke-auto-update-quick-check')) {
        if (!svnPath) throw new Error('自动更新冒烟测试需要 svn.exe');
        const quick = process.argv.includes('--smoke-auto-update-quick-check');
        const testRoot = path.resolve('local-artifacts', 'svn-smoke');
        fs.mkdirSync(testRoot, { recursive: true });
        const root = fs.mkdtempSync(path.join(testRoot, '.tmp-auto-update-'));
        try {
          const repository = path.join(root, 'repository');
          const writer = path.join(root, 'writer');
          const target = path.join(root, 'target');
          const svnadmin = path.join(path.dirname(svnPath), 'svnadmin.exe');
          const run = (exe, args) => {
            const result = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true, timeout: 15000 });
            if (result.status !== 0) throw new Error(`${path.basename(exe)} ${args[0]}：${result.stderr || result.error?.message || result.stdout}`);
          };
          run(svnadmin, ['create', repository]);
          const url = `${pathToFileURL(repository).href}/trunk`;
          run(svnPath, ['mkdir', url, '-m', 'initial', '--non-interactive']);
          run(svnPath, ['checkout', url, writer, '--non-interactive']);
          fs.writeFileSync(path.join(writer, 'build.txt'), 'v1');
          run(svnPath, ['add', path.join(writer, 'build.txt'), '--non-interactive']);
          run(svnPath, ['commit', writer, '-m', 'first build', '--non-interactive']);
          if (quick) await syncLightweight({ svnPath, url, folder: target });
          else run(svnPath, ['checkout', url, target, '--non-interactive']);
          data.packages = [{ id: 'auto-fixture', name: '自动更新测试包', folder: target, url, executable: 'build.txt', autoUpdate: true }];
          await autoUpdater.run();
          if (transfers.length || updateChecks.get('auto-fixture')?.state !== 'current') throw new Error('无远端变化时不应创建下载任务');
          run(svnPath, ['mkdir', `${pathToFileURL(repository).href}/unrelated`, '-m', 'unrelated', '--non-interactive']);
          await autoUpdater.run();
          if (transfers.length) throw new Error('其他目录的提交不应触发此包更新');
          fs.writeFileSync(path.join(writer, 'build.txt'), 'v2');
          run(svnPath, ['commit', writer, '-m', 'updated', '--non-interactive']);
          data.packages = [{ id: 'auto-fixture', name: '自动更新测试包', folder: target, url, executable: 'build.txt', autoUpdate: false }];
          const switched = await window.webContents.executeJavaScript("window.packageApp.setAutoUpdate('auto-fixture', true)");
          for (let attempt = 0; attempt < 80 && !transfers.some((entry) => entry.packageId === 'auto-fixture' && entry.state !== 'running'); attempt++) await new Promise((resolve) => setTimeout(resolve, 250));
          const transfer = transfers.find((entry) => entry.packageId === 'auto-fixture');
          const content = fs.readFileSync(path.join(target, 'build.txt'), 'utf8');
          const result = { quick, switched, content, transferState: transfer?.state, checkedState: updateChecks.get('auto-fixture')?.state };
          if (!switched.autoUpdate || content !== 'v2' || transfer?.state !== 'done' || result.checkedState !== 'current') throw new Error('开关触发自动更新失败：' + JSON.stringify(result));
          const count = transfers.length;
          await autoUpdater.run();
          const noOp = await window.webContents.executeJavaScript("window.packageApp.update('auto-fixture')");
          if (transfers.length !== count || noOp.started || !noOp.current) throw new Error('重复检查或手动更新创建了无意义任务');
          if (!quick) {
            const { DatabaseSync } = require('node:sqlite');
            const database = new DatabaseSync(path.join(target, '.svn', 'wc.db'));
            const wcId = database.prepare('SELECT id FROM WCROOT LIMIT 1').get().id;
            database.prepare('INSERT INTO WC_LOCK(wc_id,local_dir_relpath,locked_levels) VALUES(?,?,?)').run(wcId, '', -1);
            database.close();
            await checkPackageUpdate('auto-fixture');
            if (updateChecks.get('auto-fixture')?.state !== 'cleanup') throw new Error('工作副本锁定未显示清理状态：' + JSON.stringify(updateChecks.get('auto-fixture')) + spawnSync(svnPath, ['status', '--show-updates', '--xml', target], { encoding: 'utf8', windowsHide: true }).stdout);
            await autoUpdater.run();
            if (transfers.length !== count) throw new Error('锁定的工作副本不应自动更新');
            const cleaned = runSvn('auto-fixture', 'cleanup');
            if (!(await cleaned.completion).success) throw new Error('SVN 清理失败');
            await checkPackageUpdate('auto-fixture');
            if (updateChecks.get('auto-fixture')?.state !== 'current') throw new Error('清理完成后状态未恢复');
          }
          result.unchangedSkipped = true;
          result.unrelatedSkipped = true;
          result.cleanupVerified = !quick;
          console.log(JSON.stringify(result));
        } finally {
          if (path.resolve(root).startsWith(testRoot + path.sep) && !jobs.has('auto-fixture')) fs.rmSync(root, { recursive: true, force: true });
        }
        app.exit(0);
        return;
      }
      if (process.argv.includes('--smoke-settings-check')) {
        data.settings = normalizeSettings({ startupCheck: false, autoCheck: false });
        saveData();
        const interaction = await window.webContents.executeJavaScript(`(async () => {
          state = await window.packageApp.load(); page = 'settings'; settingsTab = 'general'; render();
          const wait = async (condition) => { for (let n = 0; n < 100; n++) { if (condition()) return; await new Promise((resolve) => setTimeout(resolve, 30)); } throw new Error('等待设置自动保存超时'); };
          const change = (name, value) => { const field = document.querySelector('#general-settings [name="' + name + '"]'); if (!field) throw new Error('缺少设置项 ' + name); if (field.type === 'checkbox') { if (field.checked !== value) field.click(); } else { field.value = value; field.dispatchEvent(new Event('change', { bubbles: true })); } };
          change('startupCheck', true);
          await wait(() => state.settings.startupCheck === true && document.querySelector('.toast-message')?.textContent === '保存成功');
          change('closeToTray', 'tray'); change('theme', 'dark'); change('launchAtLogin', true);
          await wait(() => state.settings.closeToTray && state.settings.theme === 'dark' && state.settings.launchAtLogin);
          change('autoCheck', true);
          await wait(() => state.settings.autoCheck === true);
          change('autoCheck', false);
          await wait(() => state.settings.autoCheck === false);
          change('updateIntervalSeconds', '47');
          await wait(() => state.settings.updateIntervalSeconds === 47);
          change('updateIntervalSeconds', '0');
          await wait(() => Boolean(document.querySelector('#update-interval-error')?.textContent));
          if (state.settings.updateIntervalSeconds !== 47) throw new Error('无效间隔覆盖了已保存配置');
          const field = document.querySelector('[name=updateIntervalSeconds]');
          field.value = '93'; field.focus(); field.dispatchEvent(new Event('input', { bubbles: true }));
          render();
          if (document.activeElement?.name !== 'updateIntervalSeconds' || document.activeElement.value !== '93') throw new Error('状态刷新丢失了输入或焦点');
          await wait(() => state.settings.updateIntervalSeconds === 93);
          document.querySelector('[data-settings-tab="ota"]').click();
          const changeOta = (value) => { const field = document.querySelector('#ota-form [name=otaUrl]'); field.value = value; field.dispatchEvent(new Event('change', { bubbles: true })); };
          changeOta('https://intranet.example.com/package/manifest.json');
          await wait(() => state.otaUrl === 'https://intranet.example.com/package/manifest.json');
          document.querySelector('[data-settings-tab="general"]').click();
          change('theme', 'light'); change('theme', 'dark'); change('theme', 'light');
          await wait(() => state.settings.theme === 'light' && document.body.dataset.theme === 'light');
          await settingsSaveQueue;
          if (state.settings.theme !== 'light') throw new Error('快速切换导致旧保存覆盖新值');
          document.querySelector('[data-settings-tab="ota"]').click();
          changeOta('file:///invalid');
          await wait(() => Boolean(document.querySelector('#settings-ota-error')?.textContent));
          if (state.otaUrl !== 'https://intranet.example.com/package/manifest.json') throw new Error('无效更新地址覆盖已保存地址');
          changeOta('https://intranet.example.com/package/manifest.json');
          document.querySelector('[data-page="packages"]').click();
          document.querySelector('[data-page="settings"]').click();
          document.querySelector('[data-settings-tab="general"]').click();
          if (document.querySelector('[name=updateIntervalSeconds]').value !== '93') throw new Error('设置页面切换后数据未保留');
          await settingsSaveQueue;
          const savedBefore = await window.packageApp.load();
          for (const patch of [{ updateIntervalSeconds: 0 }, { otaUrl: 'file:///invalid' }]) {
            let rejected = false;
            try { await window.packageApp.saveSettings(patch); } catch { rejected = true; }
            if (!rejected) throw new Error('后端未拒绝无效配置');
          }
          const savedAfter = await window.packageApp.load();
          if (savedBefore.otaUrl !== savedAfter.otaUrl || savedAfter.settings.updateIntervalSeconds !== 93) throw new Error('后端无效配置校验破坏了已保存内容');
          document.querySelector('[data-settings-tab="ota"]').click();
          const otaField = document.querySelector('#ota-url');
          otaField.value = 'https://intranet.example.com/package/next.json';
          otaField.dispatchEvent(new Event('input', { bubbles: true }));
          await wait(() => state.otaUrl === 'https://intranet.example.com/package/next.json');
          document.querySelector('[data-settings-tab="general"]').click();
          if (document.querySelector('[name=otaUrl]')) throw new Error('通用设置不应重复显示 OTA 地址');
          document.querySelector('[data-settings-tab="ota"]').click();
          changeOta('https://intranet.example.com/package/manifest.json');
          document.querySelector('[data-settings-tab="general"]').click();
          change('theme', 'system');
          await settingsSaveQueue;
          if (document.body.dataset.theme !== (systemAppearance.matches ? 'dark' : 'light')) throw new Error('跟随系统主题未生效');
          change('theme', 'light');
          await settingsSaveQueue;
          const generalGroupCount = document.querySelectorAll('.general-settings-group').length;
          const generalHasOtaField = Boolean(document.querySelector('#general-settings [name=otaUrl]'));
          document.querySelector('[data-settings-tab="ota"]').click();
          const otaControls = ['#ota-form [name=otaUrl]', '[data-act="ota-check"]', '[data-act="ota-host-toggle"]', '[data-act="ota-host-publish"]'].every(selector => Boolean(document.querySelector(selector)));
          return { automaticSave: true, validation: true, rapidChanges: true, draftAndFocus: true, theme: document.body.dataset.theme, groupCount: generalGroupCount, hasSaveButton: Boolean(document.querySelector('#general-settings button[type=submit]')), generalHasOtaField, otaControls };
        })()`);
        const persisted = readData();
        const result = { ...interaction, startupCheck: persisted.settings.startupCheck, interval: persisted.settings.updateIntervalSeconds, theme: persisted.settings.theme, tray: persisted.settings.closeToTray, login: persisted.settings.launchAtLogin, ota: persisted.otaUrl };
        if (!result.startupCheck || result.interval !== 93 || result.theme !== 'light' || !result.tray || !result.login || result.groupCount !== 4 || result.hasSaveButton || result.generalHasOtaField || !result.otaControls || result.ota !== 'https://intranet.example.com/package/manifest.json') throw new Error('设置页面保存或 OTA 控件显示失败：' + JSON.stringify(result));
        const screenshot = path.join(app.getPath('userData'), 'smoke-settings-autosave.png');
        window.showInactive();
        await new Promise((resolve) => setTimeout(resolve, 300));
        fs.writeFileSync(screenshot, (await window.webContents.capturePage()).toPNG());
        result.screenshot = screenshot;
        console.log(JSON.stringify(result));
        app.exit(0);
        return;
      }
      if (process.argv.includes('--smoke-launcher-storage-check')) {
        fs.writeFileSync(filename(), JSON.stringify({ packages: [], presets: [], accounts: [], catalogVersion: 1, launcherPresetVersion: 1, launcher: { packageId: 'shipping', region: 'cn', launcherExe: 'D:\\Launchers\\Calabiyau.exe', dirServer: 'example.com:12345', dirVersion: '0.0.0.0' } }));
        data = readData();
        if (data.launchers.length !== 1 || data.launchers[0].serverId !== 'custom' || 'launcher' in data) throw new Error('旧启动器配置迁移失败');
        data.launchers.push({ ...data.launchers[0], id: crypto.randomUUID(), name: '第二套启动器' });
        saveData();
        data = readData();
        if (data.launchers.length !== 2 || data.launchers[1].name !== '第二套启动器') throw new Error('多套启动器配置持久化失败');
      }
      if (process.argv.includes('--smoke-manual-pull-mode-check')) {
        const root = app.getPath('userData');
        smokeScanRoot = root;
        const folder = path.join(root, 'external-package');
        fs.mkdirSync(path.join(folder, '.WindowsNoEditorSync'), { recursive: true });
        const url = builtInPresets()[0].url;
        fs.writeFileSync(path.join(folder, '.WindowsNoEditorSync', 'state.json'), JSON.stringify({ url }));
        const scanPreview = { roots: [], scanned: 1, found: [{ folder, url, name: 'External', category: '主干', executable: 'Client.exe', pullMode: 'unknown', imported: false }] };
        const initial = await window.webContents.executeJavaScript('modal = { kind: "scan", result: ' + JSON.stringify(scanPreview) + ' }; render(); document.querySelector("[data-scan-mode]").value');
        if (initial !== 'unknown') throw new Error('扫描结果缺少拉取方式选择：' + initial);
        await window.webContents.executeJavaScript('document.querySelector("[data-scan-mode]").value = "quick"; document.querySelector("[data-act=import-scan]").click()').catch((error) => { throw new Error('点击扫描导入：' + error.message); });
        for (let attempt = 0; attempt < 40 && data.packages.length === 0; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
        const item = data.packages[0];
        if (item?.pullMode !== 'quick' || data.pullHistory[pullHistoryKey(folder, url)] !== 'quick') throw new Error('扫描导入未保存快速标记');
        const editorMode = await window.webContents.executeJavaScript('modal = { kind: "package", item: state.packages[0] }; render(); document.querySelector("#field-pull-mode").value').catch((error) => { throw new Error('包体详情渲染：' + error.message); });
        if (editorMode !== 'quick') throw new Error('包体详情未显示拉取方式');
        await window.webContents.executeJavaScript('window.packageApp.savePackage({ ...state.packages[0], pullMode: "stable" })').catch((error) => { throw new Error('保存稳定标记：' + error.message); });
        if (data.packages[0].pullMode !== 'stable' || data.pullHistory[pullHistoryKey(folder, url)] !== 'stable') throw new Error('包体详情未保存稳定标记');
        await window.webContents.executeJavaScript('window.packageApp.savePackage({ ...state.packages[0], pullMode: "unknown" })').catch((error) => { throw new Error('清除拉取方式：' + error.message); });
        if (data.packages[0].pullMode !== 'unknown' || data.pullHistory[pullHistoryKey(folder, url)]) throw new Error('未记录标记未清除历史');
        const scan = await window.webContents.executeJavaScript('window.packageApp.scanLocal(' + JSON.stringify([root]) + ')').catch((error) => { throw new Error('重新扫描：' + error.message); });
        if (scan.found.find((entry) => entry.folder === folder)?.pullMode !== 'unknown') throw new Error('重新扫描未保留未知标记');
        console.log(JSON.stringify({ imported: true, edited: true, cleared: true, rescanned: true }));
        app.exit(0);
        return;
      }
      if (process.argv.includes('--smoke-flow')) {
        const root = app.getPath('userData');
        smokeScanRoot = root;
        const repository = path.join(root, 'repository');
        const svnadmin = path.join(path.dirname(svnPath), 'svnadmin.exe');
        const command = (exe, args) => {
          const result = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true });
          if (result.status !== 0) throw new Error(`${exe}: ${result.stderr || result.stdout}`);
        };
        command(svnadmin, ['create', repository]);
        const url = `${pathToFileURL(repository).href}/trunk`;
        command(svnPath, ['mkdir', url, '-m', 'smoke']);
        const preset = await window.webContents.executeJavaScript(`window.packageApp.savePreset(${JSON.stringify({ name: '主干预设', category: '主干', url, executable: 'Client.exe' })})`);
        const checkout = path.join(root, 'checkout');
        const started = await window.webContents.executeJavaScript(`window.packageApp.checkoutPreset(${JSON.stringify(preset.id)}, ${JSON.stringify(checkout)})`);
        const checkedOut = await jobs.get(started.id).completion;
        if (!checkedOut.success || !fs.existsSync(path.join(checkout, '.svn'))) throw new Error(`预设拉取失败：${checkedOut.message}`);
        const updated = runSvn(started.id, 'update');
        if (!(await updated.completion).success) throw new Error('SVN 更新失败');
        const external = path.join(root, 'external');
        command(svnPath, ['checkout', url, external, '--non-interactive']);
        const scan = await window.webContents.executeJavaScript('window.packageApp.scanLocal()');
        const candidate = scan.found.find((entry) => entry.folder === external);
        if (!candidate) throw new Error('本地扫描未找到外部工作副本');
        await window.webContents.executeJavaScript(`window.packageApp.importScan(${JSON.stringify([{ ...candidate, name: '外部包体', category: '分支', url: '', executable: '' }])})`);
        const imported = data.packages.find((entry) => entry.folder === external);
        await window.webContents.executeJavaScript(`window.packageApp.setAutoUpdate(${JSON.stringify(imported.id)}, true)`);
        await window.webContents.executeJavaScript(`window.packageApp.reorderPackage(${JSON.stringify(imported.id)}, ${JSON.stringify(started.id)})`);
        if (data.packages[0].id !== imported.id) throw new Error('包体排序未保存');
        await window.webContents.executeJavaScript(`window.packageApp.pinPackage(${JSON.stringify(imported.id)})`);
        if (!imported.pinned) throw new Error('包体置顶未保存');
        const repaired = runSvn(imported.id, 'repair');
        if (!(await repaired.completion).success) throw new Error('SVN 修复失败');
        const cleaned = runSvn(imported.id, 'cleanup');
        if (!(await cleaned.completion).success) throw new Error('SVN 缓存整理失败');
        const result = { presetCount: data.presets.length, packageCount: data.packages.length, importedAutoUpdate: imported.autoUpdate, checkout: checkedOut.success, update: true, scan: Boolean(candidate), reorder: data.packages[0].id === imported.id, pin: imported.pinned, repair: true, cleanup: true };
        fs.writeFileSync(path.join(root, 'flow-result.json'), JSON.stringify(result, null, 2));
        console.log(JSON.stringify(result));
        app.exit(0);
        return;
      }
      const smokePage = process.argv.find((arg) => arg.startsWith('--smoke-page='))?.split('=')[1];
      if (smokePage) {
        if (process.argv.includes('--smoke-narrow')) window.setSize(980, 760);
        const sample = {
          packages: [
            { id: 'trunk', name: '发布 Shipping', category: '发布', pullMode: 'stable', folder: 'D:\\Packages\\Trunk', url: 'https://svn.example.com/trunk', executable: 'Client.exe', checkedOut: true, autoUpdate: true, metadata: { version: '840818', revision: '981', commits: [{ revision: '981', author: 'build.pipeline', date: '2026-11-18T06:20:00Z', message: '发布 Shipping 客户端构建 840818' }, { revision: '969', author: 'build.pipeline', date: '2026-11-15T01:07:46Z', message: '发布客户端构建 840769' }] } },
            { id: 'branch', name: '主干 Development', category: '主干', pullMode: 'quick', folder: 'D:\\Packages\\Branch', url: 'https://svn.example.com/branch', executable: 'Client.exe', checkedOut: true, metadata: { version: '840769', revision: '969', commits: [{ revision: '969', author: 'build.pipeline', date: '2026-11-15T01:07:46Z', message: '主干 Development 客户端构建 840769' }] } },
          ],
          presets: [
            { id: 'trunk-preset', name: '主干客户端', category: '主干', folder: 'D:\\Packages\\Trunk', url: 'https://svn.example.com/trunk', executable: 'Client.exe' },
            { id: 'pending', name: '预发布客户端', category: '预发布', folder: 'D:\\Packages\\Pending', url: 'https://svn.example.com/pending', executable: 'Client.exe' }
          ],
          accounts: [{ id: 'account-a', name: '测试账号 A', username: 'tester-a', hasPassword: true }, { id: 'account-b', name: '测试账号 B', username: 'tester-b', hasPassword: true }], jobs: [],
          transfers: [{ id: 'example', packageId: 'trunk', packageName: '主干客户端', action: 'update', state: 'done', processed: 17, message: 'Updated to revision 42.', startedAt: new Date().toISOString(), events: [{ time: new Date().toISOString(), message: '开始更新 SVN 工作副本', type: 'info' }, { time: new Date().toISOString(), message: 'U  WindowsNoEditor/Client.exe', type: 'output' }, { time: new Date().toISOString(), message: 'SVN 更新完成', type: 'success' }] }],
          instances: [{ id: 'smoke-instance', packageId: 'branch', packageName: '主干 Development', accountName: '测试账号 A', state: 'running', pid: 12345 }], launching: [], svn: true
        };
        if (smokePage === 'launcher') {
          sample.packages[0].url = 'https://svn.example.com/D1Build/Branches/BuildVersion/Dist/Shipping/WindowsNoEditor';
          sample.packages.push({ id: 'overseas', name: '海外 Shipping', category: '海外', folder: 'D:\\Packages\\Overseas', url: 'https://svn.example.com/D1Build/Branches/BuildVersion/International/I18N_Dist/Shipping/WindowsNoEditor', executable: 'Strinova.exe', checkedOut: true });
          sample.serverPresets = [
            { id: 'cn-advance', region: 'cn', name: '示例国服', address: '192.0.2.10:11001', version: '0.0.0.0' },
            { id: 'cn-trunk', region: 'cn', name: '示例主干', address: '192.0.2.12:20013', version: '1.6.0.5870' },
            { id: 'overseas-experience', region: 'overseas', name: '示例海外', address: '192.0.2.11:11001', version: '0.0.0.0' },
          ];
          sample.launchers = [
            { id: 'advance-launcher', name: '国内启动器', packageId: 'trunk', region: 'cn', launcherExe: 'D:\\Launchers\\Calabiyau.exe', serverId: 'cn-advance', dirServer: '192.0.2.10:11001', dirVersion: '0.0.0.0', launcherVersion: '1.19.1.7' },
            { id: 'overseas-launcher', name: '海外启动器', packageId: 'overseas', region: 'overseas', launcherExe: 'D:\\Launchers\\Strinova.exe', serverId: 'overseas-experience', dirServer: '192.0.2.11:11001', dirVersion: '0.0.0.0' },
          ];
        }
        if (smokePage === 'private') {
          sample.packages.push(
            { id: 'private-outer', kind: 'resource', resourceType: 'other', name: '主干 外围服', category: '主干', region: 'cn', folder: 'E:\\PaperManSvr\\Trunk\\HiveOneSvr', checkedOut: true, updateCheck: { state: 'available' } },
            { id: 'private-battle', kind: 'resource', resourceType: 'server', name: '主干 战斗服', category: '主干', region: 'cn', folder: 'E:\\PaperManSvr\\Trunk\\DSDevelopment', checkedOut: true },
          );
          sample.privateProfiles = { '主干': { outerId: 'private-outer', battleId: 'private-battle' } };
          sample.privateRuntime = { portOpen: false, starting: false };
          sample.privateOutput = [];
        }
        if (process.argv.includes('--smoke-resource-state-check')) sample.packages.push({ id: 'config-resource', kind: 'resource', resourceType: 'config', name: '主干配置表', category: '配置表', folder: 'D:\\Resources\\Config', url: 'https://svn.example.com/config', checkedOut: true, updateCheck: { state: 'current' } });
        if (process.argv.includes('--smoke-scroll-check')) sample.packages.push(...Array.from({ length: 12 }, (_, index) => ({ ...sample.packages[1], id: `branch-${index}`, name: `分支测试包 ${index + 2}` })));
        if (process.argv.includes('--smoke-package-layout-check')) sample.packages[0].updateCheck = { state: 'available' };
        if (process.argv.includes('--smoke-installed-launchers')) {
          sample.launchers = publicData().launchers;
          sample.packages[0].executable = 'Calabiyau.exe';
          sample.packages[1].executable = 'Calabiyau.exe';
        }
        if (process.argv.includes('--smoke-launcher-submit-check') || process.argv.includes('--smoke-launcher-current-check')) {
          const smokeRoot = app.getPath('userData');
          process.env.LOCALAPPDATA = path.join(smokeRoot, 'local');
          const launcherExe = path.join(smokeRoot, 'launcher', 'Launcher.exe');
          fs.mkdirSync(path.dirname(launcherExe), { recursive: true });
          fs.writeFileSync(launcherExe, '');
          fs.writeFileSync(path.join(path.dirname(launcherExe), 'config.ini'), '[Game]\r\nCurrentGameVersion=1.0.0.0\r\nGamePath=C:/old\r\n');
          data.packages = ['old', 'next'].map((id) => {
            const folder = path.join(smokeRoot, id);
            fs.mkdirSync(path.join(folder, '.svn'), { recursive: true });
            fs.writeFileSync(path.join(folder, 'Calabiyau.exe'), '');
            return { id, name: id, folder, executable: 'Calabiyau.exe' };
          });
          data.launchers = [{ id: 'smoke-launcher', name: '国服', packageId: 'old', region: 'cn', launcherExe, serverId: 'current', launcherVersion: '1.0.0.0' }];
          if (process.argv.includes('--smoke-launcher-current-check')) {
            fs.writeFileSync(path.join(path.dirname(launcherExe), 'config.ini'), `[Game]\r\nCurrentGameVersion=1.0.0.0\r\nGamePath=${data.packages[0].folder}\r\n`);
          }
          sample.packages = data.packages.map((item) => ({ ...item, checkedOut: true }));
          sample.launchers = publicData().launchers;
        }
        sample.settings = normalizeSettings({ theme: process.argv.find((arg) => arg.startsWith('--smoke-theme='))?.split('=')[1] || 'light' });
        await window.webContents.executeJavaScript(`state = ${JSON.stringify(sample)}; page = ${JSON.stringify(smokePage)}; settingsTab = ${JSON.stringify(process.argv.find((arg) => arg.startsWith('--smoke-settings-tab='))?.split('=')[1] || 'general')}; render()`);
        if (process.argv.includes('--smoke-package-layout-check')) {
          const result = await window.webContents.executeJavaScript(`(async () => {
            const titleText = document.createRange();
            titleText.selectNodeContents(document.querySelector('.breadcrumb'));
            const title = titleText.getBoundingClientRect();
            const svn = document.querySelector('.svn-status').getBoundingClientRect();
            const controls = document.querySelector('.window-controls').getBoundingClientRect();
            const badge = document.querySelector('.package-state.update');
            const rounded = badge && parseFloat(getComputedStyle(badge).borderTopLeftRadius) >= 20;
            const labels = [...document.querySelectorAll('[data-act="update"]')].map((button) => button.textContent);
            const calls = [];
            call = async (...args) => { calls.push(args); return { started: true }; };
            const onlyAvailable = [...document.querySelectorAll('.package-row [data-act="update"]')].every((button) => button.dataset.id === 'trunk') && !document.querySelector('.page-packages .page-head');
            document.querySelector('[data-act="update"][data-id="trunk"]').click();
            await new Promise((resolve) => setTimeout(resolve, 0));
            state.jobs = [{ id: 'trunk', action: 'update', state: 'running' }];
            render();
            const busy = Boolean(document.querySelector('.package-row[data-package-id="trunk"] .package-state.downloading'));
            state.jobs = [];
            state.packages[1].updateCheck = { state: 'cleanup', cleanupRequired: true, message: 'Working copy locked' };
            render();
            const cleanup = Boolean(document.querySelector('.package-row[data-package-id="branch"] [data-act="cleanup"]')) && !document.querySelector('.package-row[data-package-id="branch"] [data-act="update"]');
            return { cleanup, titleSeparated: svn.left > title.right + 40, controlsSeparated: controls.left > svn.right, rounded, busy, onlyAvailable, noCheckButton: !labels.includes('检查更新') && !labels.includes('更新至最新'), clicked: calls.some(([method, id]) => method === 'update' && id === 'trunk') };
          })()`);
          if (!Object.values(result).every(Boolean)) throw new Error('包体布局检查失败：' + JSON.stringify(result));
        }
        if (process.argv.includes('--smoke-download-interaction-check')) {
          const result = await window.webContents.executeJavaScript(`(async () => {
            document.querySelector('[data-download-tab="history"]').click();
            const history = downloadTab === 'history' && document.querySelector('.history-record')?.textContent.includes('主干客户端');
            document.querySelector('[data-act="toggle-transfer"]')?.click();
            const expanded = Boolean(document.querySelector('.history-record.open .history-detail'));
            const log = Boolean(document.querySelector('.history-record.open .history-log'));
            const closed = !document.querySelector('.history-record [data-act="show-transfer-log"]');
            document.querySelector('[data-download-tab="current"]').click();
            const current = downloadTab === 'current';
            state.transfers.unshift(...[
              { id: 'running-example', packageId: 'branch', packageName: '主干 国服 开发包', mode: 'quick', action: 'update', state: 'running', processed: 108, total: 120, bytes: 35 * 1024 ** 3, totalBytes: 44 * 1024 ** 3, speed: 2.34 * 1024 ** 2, message: 'WindowsNoEditor/PM/Content/Paks/pakchunk40_s2-WindowsNoEditor.pak', events: [{ message: '正在同步文件', type: 'output' }] },
              { id: 'running-stable', packageId: 'trunk', packageName: '主干 国服 开发包', mode: 'stable', action: 'update', state: 'running', processed: 98, message: 'WindowsNoEditor/PM/Content/Paks/pakchunk10_s16-WindowsNoEditor.pak', events: [] },
            ]);
            render();
            const cards = document.querySelectorAll('.current-task').length === 2;
            const visibleControls = document.querySelectorAll('.current-task [data-act="show-transfer-log"]').length === 2 && document.querySelectorAll('.current-task [data-act="cancel"]').length === 2;
            const realProgress = document.querySelector('.current-task [role="progressbar"]').getAttribute('aria-valuenow') === '80' && Boolean(document.querySelector('.current-task .download-bar.pending'));
            const noOverflow = document.querySelector('.main').scrollWidth <= document.querySelector('.main').clientWidth;
            const calls = [];
            call = async (...args) => { calls.push(args); return { started: true }; };
            document.querySelector('.current-task [data-act="show-transfer-log"]')?.click();
            const liveLog = Boolean(document.querySelector('.log-modal .log-view'));
            document.querySelector('[data-act="close-log"]')?.click();
            document.querySelector('[data-act="cancel"][data-id="branch"]')?.click();
            await new Promise((resolve) => setTimeout(resolve, 0));
            return { liveLog, cards, visibleControls, realProgress, noOverflow, history, expanded, log, closed, current, canceled: calls.some(([method, id]) => method === 'cancel' && id === 'branch') };
          })()`);
          if (!Object.values(result).every(Boolean)) throw new Error('下载进度交互检查失败：' + JSON.stringify(result));
        }
        const smokeModal = process.argv.find((arg) => arg.startsWith('--smoke-modal='))?.split('=')[1];
        if (process.argv.includes('--smoke-installed-launchers')) {
          const cards = await window.webContents.executeJavaScript("[...document.querySelectorAll('.launcher-card')].map((card) => ({ name: card.querySelector('h2').textContent, path: card.querySelector('.launcher-card-footer > span').textContent, status: card.querySelector('.launcher-card-status').textContent, gamePath: card.querySelector('.launcher-card-body p').textContent, launchDisabled: card.querySelector('[data-act=launcher-card-launch]').disabled }))");
          if (cards.some((card, index) => { const profile = sample.launchers[index]; const current = Boolean(profile.pathOnly && !profile.packageId); const ready = profile.launcherInstalled !== false && (current ? profile.currentGameInstalled : profile.officialInstalled); return card.gamePath !== (current ? profile.currentGamePath || '请重新选择包体' : profile.officialGamePath) || card.status !== (current ? ready ? '已保存' : '待检查' : ready ? '官方包体' : '官方包未安装') || card.launchDisabled === ready; }) || cards.length !== 3 || !['国服', '海外', '体验服'].every((name) => cards.some((card) => card.name === name))) throw new Error('内置启动器卡片检查失败：' + JSON.stringify(cards));
          const packageChoices = await window.webContents.executeJavaScript("(() => { document.querySelectorAll('[data-act=launcher-edit]')[0].click(); const select = document.querySelector('#launcher-package'); const cn = [...select.options]; const cnOk = cn.length >= 4 && cn.some((entry) => entry.value === '__current__' && entry.selected) && cn.some((entry) => entry.textContent.includes('主干 Development') && !entry.disabled) && cn.some((entry) => entry.textContent.includes('海外 Shipping') && entry.disabled) && cn.every((entry) => !entry.textContent.includes('\\\\Packages\\\\') && !entry.textContent.includes('D:/Example/')); const advancedClosed = !document.querySelector('.launcher-advanced').open; select.value = 'branch'; select.dispatchEvent(new Event('change', { bubbles: true })); const pathBelow = document.querySelector('.launcher-path').textContent === 'D:\\\\Packages\\\\Branch'; document.querySelector('#launcher-form [data-act=close]').click(); document.querySelectorAll('[data-act=launcher-edit]')[1].click(); const overseas = [...document.querySelector('#launcher-package').options]; return { cnOk, advancedClosed, pathBelow, overseasOk: overseas.length >= 4 && overseas.some((entry) => entry.textContent.includes('主干 Development') && entry.disabled) && overseas.some((entry) => entry.textContent.includes('海外 Shipping') && !entry.disabled) }; })()");
          if (!packageChoices.cnOk || !packageChoices.advancedClosed || !packageChoices.pathBelow || !packageChoices.overseasOk) throw new Error('启动器包体下拉框检查失败：' + JSON.stringify(packageChoices));
          await window.webContents.executeJavaScript("document.querySelector('#launcher-form [data-act=close]').click()");
        }
        if (process.argv.includes('--smoke-launcher-submit-check')) {
          const transition = await window.webContents.executeJavaScript("(() => { document.querySelector('[data-act=launcher-edit]').click(); let select = document.querySelector('#launcher-package'); select.value = '__current__'; select.dispatchEvent(new Event('change', { bubbles: true })); select = document.querySelector('#launcher-package'); select.value = 'next'; select.dispatchEvent(new Event('change', { bubbles: true })); return { server: document.querySelector('#launcher-server-id').value, pathOnly: launcherDraft.pathOnly, version: document.querySelector('#launcher-game-version').value }; })()");
          if (transition.server === 'current' || transition.pathOnly || transition.version !== '9.9.9.99') throw new Error('当前包体切换到其他分支后未应用服务器或启动器版本：' + JSON.stringify(transition));
          await window.webContents.executeJavaScript("document.querySelector('#launcher-form [data-act=close]').click()");
          const before = await window.webContents.executeJavaScript("(() => { document.querySelector('[data-act=launcher-edit]').click(); document.querySelector('#launcher-package').value = 'next'; document.querySelector('#launcher-package').dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('#launcher-server-id').value = 'cn-trunk'; document.querySelector('#launcher-server-id').dispatchEvent(new Event('change', { bubbles: true })); const save = document.querySelector('#launcher-form .launcher-actions [type=submit]'); return { page, form: Boolean(document.querySelector('#launcher-form')), saveTag: save?.tagName, packageId: document.querySelector('#launcher-package').value, serverId: document.querySelector('#launcher-server-id').value, serverVisible: Boolean(document.querySelector('#launcher-server-id').getClientRects().length), formValid: document.querySelector('#launcher-form').checkValidity() }; })()");
          await window.webContents.executeJavaScript("document.querySelector('#launcher-form .launcher-actions [type=submit]').click()");
          for (let attempt = 0; attempt < 40 && data.launchers[0].packageId !== 'next'; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
          const after = await window.webContents.executeJavaScript("({ page, modal: modal?.kind || '', form: Boolean(document.querySelector('#launcher-form')) })");
          const dnsFile = path.join(process.env.LOCALAPPDATA, 'Calabiyau', 'Saved', 'DnsConfig.ini');
          if (!fs.existsSync(dnsFile)) throw new Error('切换未生成 DNS 配置：' + JSON.stringify({ before, after, saved: data.launchers[0], url: window.webContents.getURL() }));
          const config = fs.readFileSync(path.join(path.dirname(data.launchers[0].launcherExe), 'config.ini'), 'utf8');
          const dns = fs.readFileSync(dnsFile, 'utf8');
          console.log(JSON.stringify({ before, after, savedPackage: data.launchers[0].packageId, savedServer: data.launchers[0].serverId, url: window.webContents.getURL() }));
          if (after.page !== 'launcher' || after.form || before.saveTag !== 'BUTTON' || !before.serverVisible || data.launchers[0].packageId !== 'next' || data.launchers[0].serverId !== 'cn-trunk' || !config.includes('CurrentGameVersion=9.9.9.99') || !config.includes(data.packages[1].folder.replace(/\\/g, '/')) || !dns.includes('DirServer=192.0.2.12:20013')) throw new Error('启动器保存未完成包体与服务器切换');
        }
        if (process.argv.includes('--smoke-launcher-current-check')) {
          const launcherExe = data.launchers[0].launcherExe;
          const config = path.join(path.dirname(launcherExe), 'config.ini');
          const original = fs.readFileSync(config, 'utf8');
          const before = await window.webContents.executeJavaScript("(() => { document.querySelector('[data-act=launcher-edit]').click(); const select = document.querySelector('#launcher-package'); const current = [...select.options].find((option) => option.value === '__current__'); select.value = '__current__'; select.dispatchEvent(new Event('change', { bubbles: true })); return { currentOption: Boolean(current), selected: document.querySelector('#launcher-package').value, server: document.querySelector('#launcher-server-id').value, valid: document.querySelector('#launcher-form').checkValidity() }; })()");
          await window.webContents.executeJavaScript("document.querySelector('#launcher-form .launcher-actions [type=submit]').click()");
          for (let attempt = 0; attempt < 40 && !data.launchers[0].pathOnly; attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
          const after = await window.webContents.executeJavaScript("({ form: Boolean(document.querySelector('#launcher-form')), path: document.querySelector('.launcher-card-body p')?.textContent, launchDisabled: document.querySelector('[data-act=launcher-card-launch]')?.disabled })");
          if (!before.currentOption || before.selected !== '__current__' || before.server !== 'current' || !before.valid || !data.launchers[0].pathOnly || after.form || after.launchDisabled || after.path !== data.packages[0].folder || fs.readFileSync(config, 'utf8') !== original || fs.existsSync(`${config}.packagehub.bak`)) throw new Error('当前包体模式检查失败：' + JSON.stringify({ before, after, saved: data.launchers[0] }));
          console.log(JSON.stringify({ currentPackage: before.selected, preservedConfig: true, path: after.path }));
        }
        if (process.argv.includes('--smoke-fluent-check')) {
          const result = await window.webContents.executeJavaScript('(() => { const button = document.querySelector("[data-act=manage-packages]"); const registered = Boolean(customElements.get("fluent-button") && customElements.get("fluent-switch")); const controls = Boolean(button?.matches("fluent-button") && document.querySelector("#all-auto-update")?.matches("fluent-switch")); button.click(); const managed = page === "settings"; document.querySelector("[data-act=pull]").click(); const pull = modal?.kind === "pull"; modal = null; page = "packages"; render(); return { registered, controls, managed, pull }; })()');
          if (!Object.values(result).every(Boolean)) throw new Error('Fluent 控件交互检查失败：' + JSON.stringify(result));
        }
        if (process.argv.includes('--smoke-server-preset-check')) {
          const result = await window.webContents.executeJavaScript(`(() => {
            const cards = document.querySelectorAll('.launcher-card').length;
            document.querySelector('[data-act="launcher-add"]').click();
            const preset = document.querySelector('#launcher-server-id');
            preset.value = 'cn-trunk';
            preset.dispatchEvent(new Event('change', { bubbles: true }));
            const trunk = { address: document.querySelector('#launcher-server').value, version: document.querySelector('#launcher-version').value };
            const address = document.querySelector('#launcher-server');
            address.value = 'example.com:12345';
            address.dispatchEvent(new Event('input', { bubbles: true }));
            const custom = document.querySelector('#launcher-server-id').value;
            const region = document.querySelector('#launcher-region');
            region.value = 'overseas';
            region.dispatchEvent(new Event('change', { bubbles: true }));
            const overseas = { preset: document.querySelector('#launcher-server-id').value, address: document.querySelector('#launcher-server').value, version: document.querySelector('#launcher-version').value };
            const name = document.querySelector('#launcher-name');
            name.value = '未保存的启动器';
            name.dispatchEvent(new Event('input', { bubbles: true }));
            state = { ...state }; render();
            const draftRetained = document.querySelector('#launcher-name').value === '未保存的启动器';
            document.querySelector("#launcher-form [data-act='close']").click();
            document.querySelector("[data-act='launcher-edit'][data-id='advance-launcher']").click();
            const edited = { name: document.querySelector('#launcher-name').value, preset: document.querySelector('#launcher-server-id').value };
            return { cards, trunk, custom, overseas, draftRetained, edited, noHorizontalOverflow: document.body.scrollWidth <= window.innerWidth };
          })()`);
          if (result.cards !== 2 || result.trunk.address !== '192.0.2.12:20013' || result.trunk.version !== '1.6.0.5870' || result.custom !== 'custom' || result.overseas.preset !== 'overseas-experience' || result.overseas.address !== '192.0.2.11:11001') throw new Error(`服务器预设切换失败：${JSON.stringify(result)}`);
          if (!result.draftRetained || result.edited.name !== '国内启动器' || result.edited.preset !== 'cn-advance' || !result.noHorizontalOverflow) throw new Error('启动器卡片交互检查失败：' + JSON.stringify(result));
          await window.webContents.executeJavaScript('modal = null; launcherDraft = null; render()');
        }
        if (smokeModal === 'pull') await window.webContents.executeJavaScript("pullMode = 'preset'; modal = { kind: 'pull', presetId: 'trunk-preset' }; render()");
        if (smokeModal === 'scan') await window.webContents.executeJavaScript("modal = { kind: 'scan', result: { roots: ['C:\\\\', 'D:\\\\'], scanned: 1250, unreadable: 0, unreadablePaths: [], unmatched: 0, canceled: false, found: [{ folder: 'D:\\\\Packages\\\\Release', name: 'Release', category: '未分类', executable: 'Client.exe', imported: false }, { folder: 'D:\\\\Packages\\\\Trunk', name: 'Trunk', category: '主干', executable: 'Client.exe', imported: true }] } }; render()");
        if (smokeModal === 'multi') await window.webContents.executeJavaScript("modal = { kind: 'multi', item: state.packages[0], plan: { count: 2, startNumber: 12, accounts: ['account-a', 'account-b'], custom: false, width: '', height: '', separateSaves: false } }; render()");
        if (smokeModal === 'account') await window.webContents.executeJavaScript("modal = { kind: 'account', item: state.accounts[0], draft: { name: '测试账号 A', username: 'tester-a', password: 'example-secret' }, passwordLoading: false }; render()");
        if (smokeModal === 'launcher') await window.webContents.executeJavaScript("document.querySelector('[data-act=launcher-edit]').click()");
        if (smokeModal === 'instances') await window.webContents.executeJavaScript("modal = { kind: 'instances', item: state.packages[1] }; render()");
        if (process.argv.includes('--smoke-commit-check')) {
          const commitCount = await window.webContents.executeJavaScript(`(() => {
            document.querySelector('[data-act="toggle-commits"][data-id="trunk"]').click();
            return document.querySelectorAll('.package-row:first-child .commit-row').length;
          })()`);
          if (commitCount !== 2) throw new Error(`提交记录展开失败：${commitCount}`);
        }
        if (process.argv.includes('--smoke-pull-filter-check')) {
          const result = await window.webContents.executeJavaScript(`(() => {
            const visible = () => [...document.querySelectorAll('.package-row')].map((row) => row.dataset.packageId);
            const select = (value) => { const field = document.querySelector('#pull-filter'); field.value = value; field.dispatchEvent(new Event('change', { bubbles: true })); };
            select('stable');
            const stable = visible();
            select('quick');
            const quick = visible();
            document.querySelector('[data-package-filter="running"]').click();
            const quickRunning = visible();
            document.querySelector('[data-act="clear-filters"]').click();
            return { stable, quick, quickRunning, cleared: document.querySelector('#pull-filter').value === 'all' && visible().length === 2 };
          })()`);
          if (JSON.stringify(result.stable) !== JSON.stringify(['trunk']) || JSON.stringify(result.quick) !== JSON.stringify(['branch']) || JSON.stringify(result.quickRunning) !== JSON.stringify(['branch']) || !result.cleared) throw new Error(`拉取方式筛选失败：${JSON.stringify(result)}`);
        }
        if (process.argv.includes('--smoke-multi-check')) {
          const mapping = await window.webContents.executeJavaScript(`(() => {
            const click = (id) => document.querySelector('[data-multi-choice="' + id + '"]').click();
            click('account-a');
            click('account-a');
            return { accounts: [...modal.plan.accounts], assigned: modal.plan.accounts.map((id) => document.querySelector('[data-multi-choice="' + id + '"]').closest('label').querySelector('b').textContent) };
          })()`);
          if (JSON.stringify(mapping.accounts) !== JSON.stringify(['account-b', 'account-a']) || JSON.stringify(mapping.assigned) !== JSON.stringify(['12', '13'])) throw new Error(`多开账号映射失败：${JSON.stringify(mapping)}`);
        }
        if (process.argv.includes('--smoke-account-count-check')) {
          const counts = await window.webContents.executeJavaScript(`(() => {
            state.accounts.push({ id: 'account-c', name: '测试账号 C', hasPassword: true }); render();
            document.querySelector('[data-act="multi-clear"]').click();
            const select = (id) => { document.querySelector('[data-multi-choice="' + id + '"]').click(); return { count: modal.plan.count, preview: document.querySelectorAll('.preview-window').length, sliderDisabled: document.querySelector('#multi-count').disabled }; };
            return [select('account-a'), select('account-b'), select('account-c'), select('account-c')];
          })()`);
          if (JSON.stringify(counts) !== JSON.stringify([{ count: 1, preview: 1, sliderDisabled: true }, { count: 2, preview: 2, sliderDisabled: true }, { count: 3, preview: 3, sliderDisabled: true }, { count: 2, preview: 2, sliderDisabled: true }])) throw new Error(`账号数量联动失败：${JSON.stringify(counts)}`);
        }
        if (process.argv.includes('--smoke-account-check')) {
          const result = await window.webContents.executeJavaScript(`(() => {
            const input = document.querySelector('#field-password');
            const before = { type: input.type, value: input.value };
            document.querySelector('[data-act="toggle-password"]').click();
            const shown = { type: input.type, value: input.value };
            input.value = 'new-secret'; input.dispatchEvent(new Event('input', { bubbles: true }));
            render();
            return { before, shown, retained: document.querySelector('#field-password').value };
          })()`);
          if (result.before.type !== 'password' || result.before.value !== 'example-secret' || result.shown.type !== 'text' || result.retained !== 'new-secret') throw new Error(`账号密码编辑检查失败：${JSON.stringify(result)}`);
        }
        if (process.argv.includes('--smoke-menu-check')) {
          const result = await window.webContents.executeJavaScript(`(() => {
            document.querySelector('.package-row').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }));
            return { menu: [...document.querySelectorAll('.package-context button')].map((element) => element.textContent), handle: Boolean(document.querySelector('.drag-handle[draggable="true"]')), folder: Boolean(document.querySelector('.package-secondary-actions [data-act="open"] svg')) };
          })()`);
          if (!result.handle || !result.folder || !['置顶', '启动', '多开', '更新', '修复包体', '清理 SVN 缓存', '打开目录', '详情', '移除'].every((label) => result.menu.includes(label))) throw new Error(`包体菜单检查失败：${JSON.stringify(result)}`);
        }
        await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        if (process.argv.includes('--smoke-resource-state-check')) {
          const result = await window.webContents.executeJavaScript(`(() => {
            const card = document.querySelector('[data-package-id="config-resource"]');
            const current = Boolean(card?.querySelector('.package-state.idle')?.textContent.includes('已是最新'));
            const updateAction = Boolean(card?.querySelector('[data-act="update"]'));
            const resource = state.packages.find(item => item.id === 'config-resource');
            for (const status of ['error', 'checking', undefined]) {
              resource.updateCheck = { state: status };
              if (new DOMParser().parseFromString(window.card(resource), 'text/html').querySelector('[data-act="update"]')) throw new Error('未确认更新时显示更新按钮');
            }
            resource.updateCheck = { state: 'current' };
            if (!document.querySelector('[data-act="manage-resources"]') || document.querySelector('[data-act="resource-scan"]')) throw new Error('资源页管理入口错误');
            state.presets.push({ id: 'resource-preset', kind: 'resource', name: '仅资源预设', url: 'https://example.com/resource' });
            resourceManagement.expanded = true; presetsExpanded = true;
            const resources = packageSettings(true), packages = packageSettings();
            if (!resources.includes('仅资源预设') || resources.includes('data-act="new-preset"') || packages.includes('仅资源预设') || packages.includes('资源预设') || packages.includes('data-act="resource-pull"')) throw new Error('管理页隔离失败');
            document.querySelector('[data-act="manage-resources"]').click();
            if (settingsTab !== 'resources' || !document.querySelector('[data-act="resource-scan"]')) throw new Error('资源管理导航失败');
            document.querySelector('[data-settings-tab="packages"]').click();
            if (!document.querySelector('[data-act="scan"]') || document.querySelector('[data-act="resource-scan"]')) throw new Error('包体管理导航失败');
            page = 'resources'; render();
            return { current, updateAction };
          })()`);
          if (!result.current || result.updateAction) throw new Error(`资源更新状态检查失败：${JSON.stringify(result)}`);
        }
        if (process.argv.includes('--smoke-responsive-check')) {
          const widths = [];
          for (const width of [980, 1920]) {
            window.setSize(width, 760);
            await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
            widths.push(await window.webContents.executeJavaScript(`(() => {
              const main = document.querySelector('.main');
              const content = document.querySelector('.package-list, .config-search, .package-tools, .general-settings, .launcher-cards');
              const mainStyle = getComputedStyle(main);
              const available = main.clientWidth - parseFloat(mainStyle.paddingLeft) - parseFloat(mainStyle.paddingRight);
              return { viewport: innerWidth, available, content: content?.getBoundingClientRect().width ?? 0, overflow: document.body.scrollWidth > innerWidth };
            })()`));
          }
          if (widths.some(({ available, content, overflow, viewport }) => overflow || (smokePage !== 'settings' || viewport >= 1600) && Math.abs(available - content) > 2)) throw new Error(`窗口自适应检查失败：${JSON.stringify(widths)}`);
        }
      }
      let scrollCheck = null;
      if (process.argv.includes('--smoke-scroll-check')) {
        scrollCheck = await window.webContents.executeJavaScript(`(() => {
          const main = document.querySelector('.main');
          const sidebar = document.querySelector('.sidebar');
          const topbar = document.querySelector('.topbar');
          const before = { sidebarTop: sidebar.getBoundingClientRect().top, topbarTop: topbar.getBoundingClientRect().top, sideScroll: sidebar.scrollTop };
          main.scrollTop = main.scrollHeight;
          const result = { mainScrolled: main.scrollTop > 0, sidebarFixed: sidebar.getBoundingClientRect().top === before.sidebarTop && sidebar.scrollTop === before.sideScroll, topbarFixed: topbar.getBoundingClientRect().top === before.topbarTop };
          main.scrollTop = 0;
          return result;
        })()`);
        if (!scrollCheck.mainScrolled || !scrollCheck.sidebarFixed || !scrollCheck.topbarFixed) throw new Error(`独立滚动检查失败：${JSON.stringify(scrollCheck)}`);
      }
      if (process.argv.includes('--smoke-toast')) {
        const toast = await window.webContents.executeJavaScript("(() => { notice('国内启动器 · 已打开'); const el = document.querySelector('.toast'); const style = getComputedStyle(el); return { role: el.getAttribute('role'), text: el.querySelector('.toast-message')?.textContent, close: Boolean(el.querySelector('.toast-close')), background: style.backgroundColor }; })()");
        if (toast.role !== 'status' || toast.text !== '国内启动器 · 已打开' || !toast.close || toast.background !== 'rgb(255, 255, 255)') throw new Error(`提示样式检查失败：${JSON.stringify(toast)}`);
        window.showInactive();
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      const result = await window.webContents.executeJavaScript('({ title: document.title, text: document.body.innerText.slice(0, 300), width: document.body.scrollWidth })');
      const screenshot = path.join(app.getPath('userData'), `smoke-${smokePage || 'empty'}${process.argv.find((arg) => arg.startsWith('--smoke-modal='))?.replace('--smoke-modal=', '-') || ''}.png`);
      fs.writeFileSync(screenshot, (await window.webContents.capturePage()).toPNG());
      fs.writeFileSync(path.join(app.getPath('userData'), 'smoke.json'), JSON.stringify({ ...result, screenshot, scrollCheck }, null, 2));
      console.log(JSON.stringify({ ...result, screenshot, scrollCheck }));
      app.exit(0);
    } catch (error) { console.error(error); app.exit(1); }
  });
  if (!svnPath) log('未找到 svn.exe。请安装 TortoiseSVN 命令行工具，或设置 SVN_EXE 环境变量。', 'error');
}).catch((error) => { trace(`startup error ${error.message}`); dialog.showErrorBox('启动失败', error.message); app.quit(); });
