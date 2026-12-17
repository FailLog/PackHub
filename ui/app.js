let state = { revision: -1, packages: [], presets: [], accounts: [], jobs: [], transfers: [], instances: [], launching: [], launchers: [], serverPresets: [], privateProfiles: {}, privateRuntime: {}, privateOutput: [], svn: false };
function applyIncomingState(value) {
  const revision = Number(value?.revision);
  if (Number.isFinite(revision) && revision < state.revision) return false;
  state = value;
  return true;
}
let downloadTab = 'current';
let renderedPage = 'packages';
let prioritizingQueue = false;
const expandedTransfers = new Set();
const transferLogs = new Map();
const pendingCleanups = new Set();
const selectedQueue = new Set();
const dismissedPendingQueue = new Set();
let transferLogId = null;
let page = 'packages', settingsTab = 'general', category = '全部', packageFilter = 'all', pullFilter = 'all', modal = null, search = '', settingsSearch = '', pullMode = 'preset', contextMenu = null, draggingPackage = '', draggingQueue = '', sortMode = 'manual';
let pendingFilterRender = false;
let pullRegion = 'all', pullSearch = '', pullCheckoutMode = 'stable', presetsExpanded = false;
const resourceManagement = { search: '', expanded: false, drives: new Set() };
let scanKind = 'package';
const selectedPresets = new Set();
let scanRequest = 0, scanDrives = [], selectedScanDrives = new Set(), scanRunning = false, scanProgress = null;
let launcherDraft = null, launcherBusy = false;
const settingsDraft = {}, settingsErrors = {}, settingsTimers = new Map(), settingsPending = new Map();
let settingsSaveQueue = Promise.resolve();
const systemAppearance = window.matchMedia('(prefers-color-scheme: dark)');
function applyAppearance() {
  const theme = settingsDraft.theme ?? state.settings?.theme ?? 'system';
  document.body.dataset.theme = theme === 'system' ? (systemAppearance.matches ? 'dark' : 'light') : theme;
  window.applyFluentTheme?.(document.body.dataset.theme);
}
systemAppearance.addEventListener('change', applyAppearance);
const expandedCommits = new Set(), root = document.getElementById('app');
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const local = () => {
  const items = state.packages.filter((item) => item.kind !== 'resource' && (item.checkedOut || state.jobs.some((task) => task.id === item.id)));
  const pinned = (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
  if (sortMode === 'name') return items.sort((a, b) => pinned(a, b) || a.name.localeCompare(b.name, 'zh-CN'));
  if (sortMode === 'priority') return items;
  return items.sort(pinned);
};
const gamePathKey = (value) => String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const officialPackage = (gamePath) => local().find((item) => gamePathKey(item.folder + '/' + item.executable).replace(/\/[^/]+$/, '') === gamePathKey(gamePath));
const cats = () => ['全部', ...new Set(local().map((item) => item.category || '未分类'))];
const job = (id) => state.jobs.find((item) => item.id === id);
const labels = { packages: '包体', resources: '资源', search: '搜索', launcher: '启动器', private: '私服', tools: '工具', transfers: '下载进程', settings: '设置' };
const svgIcon = (name) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ({ packages: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z"/><path d="m4.5 7.8 7.5 4.3 7.5-4.3M12 12.2V21M8 5.3l8 4.6"/>', transfers: '<path d="M12 3v12m-4-4 4 4 4-4M4 17v3h16v-3"/>', settings: '<path d="M10 3h4l.6 2.3 2 1.2 2.3-.7 2 3.4-1.7 1.7v2.2l1.7 1.7-2 3.4-2.3-.7-2 1.2L14 21h-4l-.6-2.3-2-1.2-2.3.7-2-3.4 1.7-1.7v-2.2L3.1 9.2l2-3.4 2.3.7 2-1.2z"/><circle cx="12" cy="12" r="3"/>', folder: '<path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>', details: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>', grip: '<circle cx="9" cy="5" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="19" r="1"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v5h-5"/>', moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5Z"/>', sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>', search: '<circle cx="10.8" cy="10.8" r="6.5"/><path d="m16 16 4.5 4.5"/>', server: '<rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><path d="M7 7h.01M7 17h.01"/>', tools: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l8.3-8.3a4 4 0 0 0 5.4-5.4l-3 3-3-3z"/>' })[name] + '</svg>';
const launcherIcon = (name) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ({ monitor: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 22h8M12 18v4"/>', globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/>', sliders: '<path d="M4 7h9m4 0h3M4 17h3m4 0h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>', play: '<path d="m8 5 11 7-11 7z"/>', plus: '<path d="M12 5v14M5 12h14"/>' })[name] + '</svg>';
const dateTime = (value) => { const date = new Date(value); return value && !Number.isNaN(date.getTime()) ? date.toLocaleString('zh-CN', { hour12: false }) : ''; };

function notice(message, bad = false) {
  document.querySelector('.toast')?.remove();
  const element = document.createElement('div');
  element.className = `toast${bad ? ' error' : ''}`;
  element.setAttribute('role', bad ? 'alert' : 'status');
  const icon = document.createElement('span');
  icon.className = 'toast-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = bad ? '!' : '✓';
  const label = document.createElement('span');
  label.className = 'toast-message';
  label.textContent = String(message).replace(/^Error invoking remote method '[^']+': Error: /, '');
  const close = document.createElement('button');
  close.className = 'toast-close';
  close.type = 'button';
  close.setAttribute('aria-label', '关闭提示');
  close.textContent = '×';
  close.addEventListener('click', () => element.remove());
  element.append(icon, label, close);
  document.body.append(element);
  setTimeout(() => element.remove(), 5000);
}
async function call(method, ...args) {
  try { return await window.packageApp[method](...args); }
  catch (error) { notice(error.message, true); return null; }
}
function filterIcon(key) {
  if (key === 'updates') return '<span class="update-indicator" aria-hidden="true"></span>';
  const paths = { all: '<rect x="3" y="4" width="7" height="7" rx="1.5"/><rect x="14" y="4" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>', running: '<circle cx="12" cy="12" r="8"/><path d="m10 9 6 3-6 3z"/>', updating: '<path d="M20 12a8 8 0 1 1-2.2-5.5"/><path d="M20 4v5h-5"/>', updates: '<path d="M12 3v10m-4-4 4 4 4-4"/><path d="M5 17v3h14v-3"/>' };
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[key] || paths.all) + '</svg>';
}
function settingsIcon(key) {
  if (key === 'resources') return svgIcon('folder');
  const paths = { general: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/>', accounts: '<circle cx="9" cy="8" r="3"/><path d="M3 19a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2"/><path d="M16 19a5 5 0 0 1 5-4"/>', packages: '<rect x="3" y="7" width="18" height="14" rx="2"/><path d="M3 11h18M7 7V4h10v3"/>', ota: '<path d="M12 3v10m-4-4 4 4 4-4"/><path d="M5 17v3h14v-3"/>' };
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[key] || paths.general) + '</svg>';
}
function nav(key, count = '', action = '') {
  const icons = { packages: svgIcon('packages'), resources: svgIcon('folder'), search: svgIcon('search'), launcher: launcherIcon('play'), private: svgIcon('server'), tools: svgIcon('tools'), transfers: svgIcon('transfers'), settings: svgIcon('settings') };
  return `<button class="nav ${page === key ? 'active' : ''}" ${action ? `data-act="${action}" data-nav="${key}"` : `data-page="${key}"`}><span class="nav-icon">${icons[key]}</span>${labels[key]}${count !== '' ? `<span class="count">${count}</span>` : ''}</button>`;
}
function launcherPage() {
  const profiles = state.launchers || [];
  const cards = profiles.map((profile) => {
    const item = state.packages.find((entry) => entry.id === profile.packageId);
    const preset = (state.serverPresets || []).find((entry) => entry.id === profile.serverId);
    const busy = launcherBusy ? ' disabled' : '';
    const pathOnly = Boolean(profile.pathOnly && !profile.packageId);
    const official = Boolean(profile.officialGamePath && !profile.packageId && !pathOnly);
    const officialItem = official ? officialPackage(profile.officialGamePath) : null;
    const currentItem = pathOnly ? officialPackage(profile.currentGamePath) : null;
    const serverId = profile.serverId || (pathOnly ? 'current' : '');
    const targetPath = pathOnly ? profile.currentGamePath : official ? profile.officialGamePath : item?.folder;
    const targetName = pathOnly ? currentItem?.name || (profile.currentGamePath || '').split(/[\\/]/).filter(Boolean).at(-1) || '未设置' : official ? officialItem?.name || profile.name + '官方包体' : item?.name || '包体已移除';
    const ready = Boolean(profile.launcherInstalled !== false && (pathOnly ? profile.currentGameInstalled : official ? profile.officialInstalled !== false : item?.checkedOut && item?.executable && profile.launcherExe));
    const regionLabel = profile.name === '体验服' ? '体验服启动器' : profile.region === 'overseas' ? '海外启动器' : '国内启动器';
    return `<article class="launcher-card">
      <div class="launcher-card-top"><span class="launcher-card-icon ${profile.region === 'overseas' ? 'overseas' : ''}" aria-hidden="true">${launcherIcon(profile.region === 'overseas' ? 'globe' : 'monitor')}</span><div class="launcher-card-identity"><h2>${esc(profile.name || regionLabel)}</h2><span>${esc(regionLabel)} · ${serverId === 'current' ? '保持当前服务器' : serverId === 'disabled' ? '服务器配置已停用' : esc(preset?.name || '自定义服务器')}</span></div><span class="launcher-card-status ${ready ? '' : 'missing'}">${official ? ready ? '官方包体' : '官方包未安装' : ready ? '已保存' : '待检查'}</span></div>
      <div class="launcher-card-body"><span class="launcher-card-caption">当前包体</span><strong title="${esc(targetName)}">${esc(targetName)}</strong><p title="${esc(targetPath || '')}">${esc(targetPath || '请重新选择包体')}</p><small title="${esc(profile.dirServer || '')}">${pathOnly && serverId === 'current' ? '沿用当前包体与服务器设置' : serverId === 'current' ? '保持当前服务器' : serverId === 'disabled' ? 'DnsConfig.ini 已停用' : '服务器 ' + esc(preset?.name || '自定义') + ' · ' + esc(profile.dirServer)}</small></div>
      <div class="launcher-card-footer"><span title="${esc(profile.launcherExe || '请设置本机启动器路径')}">${esc(profile.launcherExe || '请设置本机启动器路径')}</span><div><button class="btn" data-act="launcher-edit" data-id="${esc(profile.id)}">设置</button><button class="btn primary" data-act="launcher-card-launch" data-id="${esc(profile.id)}"${busy}${ready ? '' : ' disabled'}>启动</button></div></div>
    </article>`;
  }).join('');
  return `<div class="launcher-page-head"><div><h1>启动器</h1><p>${profiles.length} 套已保存配置</p></div><button class="btn primary" data-act="launcher-add">添加启动器</button></div>` + (cards ? `<div class="launcher-cards">${cards}</div>` : '<div class="launcher-empty">还没有启动器配置。点击“添加启动器”开始。</div>');
}
function launcherEditor() {
  const draft = launcherDraft || {};
  const region = draft.region || 'cn';
  const savedProfile = state.launchers.find((entry) => entry.id === draft.id && entry.launcherExe === draft.launcherExe);
  const officialGamePath = draft.officialGamePath || savedProfile?.officialGamePath || '';
  const currentGamePath = draft.currentGamePath || savedProfile?.currentGamePath || '';
  const currentSelected = draft.packageId === '__current__' || (draft.pathOnly && !draft.packageId);
  const presets = (state.serverPresets || []).filter((item) => item.region === region);
  const serverId = presets.some((item) => item.id === draft.serverId) ? draft.serverId : ['custom', 'current', 'disabled'].includes(draft.serverId) ? draft.serverId : officialGamePath ? 'disabled' : presets[0]?.id || 'custom';
  const preset = presets.find((item) => item.id === serverId);
  const dirServer = ['current', 'disabled'].includes(serverId) ? '' : draft.dirServer || preset?.address || '';
  const dirVersion = ['current', 'disabled'].includes(serverId) ? '' : draft.dirVersion || preset?.version || '0.0.0.0';
  const choices = local();
  const selected = choices.find((item) => item.id === draft.packageId);
  const officialItem = officialGamePath ? officialPackage(officialGamePath) : null;
  const packageOptions = choices.map((item) => {
    const gameExe = String(item.executable || '').split(/[\\/]/).at(-1).toLowerCase();
    const compatible = gameExe === (region === 'cn' ? 'calabiyau.exe' : 'strinova.exe');
    return '<option value="' + esc(item.id) + '"' + (item.id === draft.packageId ? ' selected' : '') + (compatible ? '' : ' disabled') + '>' + esc(item.name) + (compatible ? '' : '（地区不匹配）') + '</option>';
  }).join('');
  const serverOptions = '<option value="current"' + (serverId === 'current' ? ' selected' : '') + '>保持当前服务器</option><option value="disabled"' + (serverId === 'disabled' ? ' selected' : '') + '>停用服务器配置（屏蔽 DnsConfig.ini）</option>' + presets.map((item) => '<option value="' + esc(item.id) + '"' + (item.id === serverId ? ' selected' : '') + '>' + esc(item.name) + ' · ' + esc(item.address) + '</option>').join('');
  const officialOption = officialGamePath ? '<option value=""' + (!draft.packageId && !currentSelected ? ' selected' : '') + '>官方包体' + (officialItem ? '（' + esc(officialItem.name) + '）' : '') + '</option>' : '<option value="">请选择包体</option>';
  const currentItem = currentGamePath ? officialPackage(currentGamePath) : null;
  const currentOption = currentGamePath ? '<option value="__current__"' + (currentSelected ? ' selected' : '') + '>当前包体' + (currentItem ? '（' + esc(currentItem.name) + '）' : '') + (draft.currentGameInstalled === false ? '（文件未找到）' : '') + '</option>' : '';
  const packageHelp = currentSelected ? currentGamePath : selected?.folder || (!draft.packageId && officialGamePath) || (choices.length ? '请选择上方包体' : '请先在包体管理中添加包体');
  const title = draft.id ? (region === 'cn' ? '国内启动器设置' : '海外启动器设置') : '添加启动器';
  const savedPathOnly = state.launchers.some((entry) => entry.id === draft.id && entry.pathOnly);
  return `<div class="modal-overlay"><form id="launcher-form" class="modal launcher-form launcher-modal">
    <input type="hidden" name="id" value="${esc(draft.id || '')}">
    <div class="modal-head"><h2>${title}</h2><button type="button" class="btn icon" data-act="close" aria-label="关闭">×</button></div>
    <div class="launcher-modal-content">
      ${draft.id ? `<input type="hidden" name="region" value="${esc(region)}">` : `<div class="launcher-form-row"><label for="launcher-region">启动器类型</label><select id="launcher-region" name="region"><option value="cn"${region === 'cn' ? ' selected' : ''}>国内启动器</option><option value="overseas"${region === 'overseas' ? ' selected' : ''}>海外启动器</option></select></div>`}
      <div class="launcher-form-row"><label for="launcher-name">配置名称</label><input id="launcher-name" name="name" required maxlength="80" value="${esc(draft.name || '')}" placeholder="例如：国内先遣服"></div>
      <div class="launcher-form-row"><label for="launcher-exe">启动器程序</label><div class="input-action"><input id="launcher-exe" name="launcherExe" required value="${esc(draft.launcherExe || '')}" placeholder="选择已安装的启动器 EXE"><button type="button" class="btn" data-act="choose-launcher-exe">浏览</button></div><button type="button" class="btn launcher-read" data-act="launcher-read-config">读取现有配置</button></div>
      <div class="launcher-form-row"><label for="launcher-package">指向包体</label><input type="hidden" name="officialGamePath" value="${esc(officialGamePath)}"><select id="launcher-package" name="packageId"${officialGamePath ? '' : ' required'}>${officialOption}${currentOption}${packageOptions}<option value="__browse_official__">选择其他位置的官方包体…</option></select><p class="launcher-path">${esc(packageHelp)}</p></div>
      <div class="launcher-form-row"><label for="launcher-server-id">服务器预设</label><select id="launcher-server-id" name="serverId">${serverOptions}<option value="custom"${serverId === 'custom' ? ' selected' : ''}>自定义服务器</option></select></div>
      <details class="launcher-advanced"${serverId === 'custom' ? ' open' : ''}><summary>版本与地址设置</summary><div class="launcher-advanced-body">
        <div class="launcher-form-row"><label for="launcher-game-version">启动器版本号</label><input id="launcher-game-version" name="launcherVersion"${currentSelected ? ' disabled' : ' required'} pattern="[0-9]+[.][0-9]+[.][0-9]+[.][0-9]+" value="${esc(draft.launcherVersion || '9.9.9.99')}"></div>
        <div class="launcher-form-row"><label for="launcher-server">服务器地址</label><input id="launcher-server" name="dirServer"${['current', 'disabled'].includes(serverId) ? ' disabled' : ' required'} value="${esc(dirServer)}" placeholder="主机名或 IP:端口"></div>
        <div class="launcher-form-row"><label for="launcher-version">DNS 版本号</label><input id="launcher-version" name="dirVersion"${['current', 'disabled'].includes(serverId) ? ' disabled' : ' required'} pattern="[0-9]+[.][0-9]+[.][0-9]+[.][0-9]+" value="${esc(dirVersion)}"></div>
      </div></details>
    </div>
    <div class="launcher-actions">${draft.id ? `<details class="launcher-more"><summary>更多操作</summary><div class="launcher-more-menu">${savedPathOnly ? '' : '<button type="button" data-act="launcher-card-configure" data-id="' + esc(draft.id) + '">应用已保存配置</button><button type="button" data-act="launcher-card-disable" data-id="' + esc(draft.id) + '">停用服务器配置</button>'}<button type="button" data-act="launcher-remove" data-id="${esc(draft.id)}">移除配置</button></div></details>` : ''}<button type="button" class="btn" data-act="close">取消</button><button type="submit" class="btn primary"${launcherBusy ? ' disabled' : ''}>${launcherBusy ? '切换中…' : '保存并切换'}</button></div>
  </form></div>`;
}
function head(name, sub, actions = '') {
  return `<div class="page-head"><div><h1>${name}</h1><p>${sub}</p></div>${actions ? `<div class="head-actions">${actions}</div>` : ''}</div>`;
}
function blank(name, sub, actions = '') {
  return `<div class="empty"><div class="empty-symbol">P</div><h2>${name}</h2><p>${sub}</p>${actions ? `<div class="empty-actions">${actions}</div>` : ''}</div>`;
}
function card(item) {
  const resource = item.kind === 'resource';
  if (resource && item.sourceType === 'local') return `<article class="package-row" data-package-id="${esc(item.id)}"><div class="package-card-main"><div class="package-information"><div class="package-heading"><h2 title="${esc(item.name)}">${esc(item.name)}</h2>${item.pinned ? '<span class="pin-badge" title="已置顶">◆</span>' : ''}<span class="package-category">${esc(item.category || '未分类')}</span></div><div class="package-state-row"><span class="package-state ready"><i class="status-dot"></i>本地目录</span><span class="package-state idle">${esc(resourceTypes[item.resourceType] || '其他资源')}</span></div><div class="package-meta"><span class="package-path" title="${esc(item.folder)}">${esc(item.folder)}</span></div></div><div class="package-actions"><div class="package-primary-actions">${item.resourceType === 'config' ? '<button class="btn primary" data-act="search-resource" data-id="' + esc(item.id) + '">搜索配置表</button>' : ''}</div><div class="package-secondary-actions"><button class="btn icon" data-act="open" data-id="${esc(item.id)}" title="打开目录" aria-label="打开目录">${svgIcon('folder')}</button><button class="btn icon" data-act="edit-package" data-id="${esc(item.id)}" title="资源详情" aria-label="资源详情">${svgIcon('details')}</button><button class="btn icon drag-handle" draggable="true" data-drag-id="${esc(item.id)}" data-act="package-menu" data-id="${esc(item.id)}" title="更多操作" aria-label="更多操作">${svgIcon('grip')}</button></div></div></div></article>`;
  const task = job(item.id) || (pendingCleanups.has(item.id) ? { action: 'cleanup' } : null);
  const latest = state.transfers.find((entry) => entry.packageId === item.id);
  const openCommits = expandedCommits.has(item.id);
  const metadata = item.metadata || {};
  const commits = metadata.commits || [];
  const marker = metadata.buildCommittedAt ? { revision: metadata.buildRevision, author: metadata.buildAuthor, date: metadata.buildCommittedAt, message: `版本 ${metadata.version || ''} 的版本文件提交` } : null;
  const newest = commits[0] || marker;
  const runningCount = state.instances.filter((instance) => instance.packageId === item.id && ['running', 'stopping'].includes(instance.state)).length;
  const stoppingCount = state.instances.filter((instance) => instance.packageId === item.id && instance.state === 'stopping').length;
  const starting = state.launching?.includes(item.id);
  const needsCleanup = item.updateCheck?.cleanupRequired || item.updateCheck?.state === 'cleanup';
  const updateAction = !task && !starting && needsCleanup ? `<button class="btn cleanup-action" data-act="cleanup" data-id="${esc(item.id)}">清理</button>` : !task && !starting && ['available', 'incomplete'].includes(item.updateCheck?.state) ? `<button class="btn primary" data-act="update" data-id="${esc(item.id)}">${item.updateCheck.state === 'incomplete' ? '继续更新' : '更新'}</button>` : '';
  const updateStatus = task?.state === 'queued' ? '<span class="package-state busy package-state-link" data-act="view-downloads" title="到下载进程页查看队列">等待下载</span>' : task && task.action !== 'cleanup' ? `<span class="package-state downloading package-state-link" data-act="view-downloads" title="到下载进程页查看进度"><i class="download-ring"></i>${({ checkout: '拉取中', update: '更新中', repair: '修复中', cleanup: '清理中' })[task.action] || '处理中'}</span>` : resource && latest?.state === 'failed' && latest.action === 'checkout' ? `<span class="package-state check-error package-state-link" data-act="view-downloads" title="${esc(latest.message || '拉取失败；到下载进程查看输出')}">拉取失败</span>` : needsCleanup ? '<span class="package-state cleanup-needed" title="' + esc(item.updateCheck?.message || 'SVN 工作副本需要清理') + '">需要清理</span>' : item.updateCheck?.state === 'error' ? '<span class="package-state check-error" title="' + esc(item.updateCheck?.message) + '">检查失败</span>' : item.updateCheck?.state === 'queued' ? '<span class="package-state busy">等待更新</span>' : item.updateCheck?.state === 'available' ? `<span class="package-state update" title="${esc(item.updateCheck?.changes?.join('；') || '远端文件有变化')}"><i class="update-indicator" aria-hidden="true"></i>有更新</span>` : item.updateCheck?.state === 'checking' ? '<span class="package-state busy">检查中</span>' : item.updateCheck?.state === 'current' ? '<span class="package-state idle">已是最新</span>' : `<span class="package-state ready"><i class="status-dot"></i>${latest?.state === 'done' && latest.action === 'update' ? '已更新' : '已就绪'}</span>`;
  const cleanupStatus = task?.action === 'cleanup' ? '<span class="package-state downloading cleanup-running" role="status"><i class="download-ring" aria-hidden="true"></i>清理中</span>' : item.updateCheck?.state === 'incomplete' ? '<span class="package-state cleanup-needed" title="工作副本更新未完成，请继续更新">需要继续更新</span>' : item.cleanup?.state === 'done' ? '<span class="package-state cleanup-done" title="' + esc(item.cleanup.message) + '">清理完成</span>' : item.cleanup?.state === 'failed' ? '<span class="package-state cleanup-needed" title="' + esc(item.cleanup.message) + '">清理失败</span>' : '';
  const runStatus = resource ? `<span class="package-state idle">${esc(resourceTypes[item.resourceType] || '其他资源')}</span>` : starting ? '<span class="package-state busy"><i class="status-spinner"></i>启动中</span>' : runningCount ? `<button class="package-state running run-status" data-act="show-instances" data-id="${esc(item.id)}" title="查看并管理运行进程"><i class="${stoppingCount ? 'status-spinner' : 'status-dot'}"></i>${stoppingCount ? '关闭中' : '运行中'} ${runningCount}</button>` : '<span class="package-state idle"><i class="status-ring"></i>未运行</span>';
  const historyError = metadata.error === 'SVN_HISTORY_UNAVAILABLE' ? '当前无法连接 SVN，提交记录暂不可用' : metadata.error === 'SVN_INFO_UNAVAILABLE' ? '无法读取工作副本修订' : metadata.error;
  const commitRows = commits.length ? commits.map((entry) => `<li class="commit-row"><span class="commit-revision">r${esc(entry.revision)}</span><div><strong>${esc(entry.message?.trim() || '未填写提交说明')}</strong><small>${esc(entry.author || '未知提交者')} · ${esc(dateTime(entry.date) || '时间未知')}</small></div></li>`).join('') : `${marker ? `<li class="commit-row"><span class="commit-revision">r${esc(marker.revision)}</span><div><strong>${esc(marker.message)}</strong><small>${esc(marker.author || '未知提交者')} · ${esc(dateTime(marker.date))}</small></div></li>` : ''}<li class="commit-empty">${esc(metadata.loading ? '正在读取 SVN 提交记录…' : historyError || '暂无更多提交记录')}</li>`;
  const commitSummary = newest ? `<strong>${esc(newest.message?.trim().split(/\r?\n/)[0] || '未填写提交说明')}</strong><span>r${esc(newest.revision)} · ${esc(dateTime(newest.date) || '时间未知')}</span>` : `<strong>${esc(metadata.loading ? '正在读取最近提交…' : historyError || '暂无最近提交')}</strong>`;
  const buildTimeText = dateTime(resource ? newest?.date : metadata.buildCommittedAt) || (metadata.loading ? '获取中…' : metadata.error ? '获取失败' : '待获取');
  const resourceAction = task ? '' : item.checkedOut ? updateAction || (latest?.state === 'failed' && latest.action === 'checkout' ? `<button class="btn primary" data-act="update" data-id="${esc(item.id)}">继续拉取</button>` : '') : `<button class="btn primary" data-act="checkout" data-id="${esc(item.id)}">重新拉取</button>`;
  const failure = !task && latest && ['failed', 'canceled'].includes(latest.state) ? `<div class="card-failure" role="status" title="${esc(latest.message)}">${latest.state === 'canceled' ? '任务已终止，可再次拉取或更新' : '上次任务失败：' + esc(latest.message)}</div>` : '';
  return `<article class="package-row ${task ? 'updating' : ''}" data-package-id="${esc(item.id)}"><div class="package-card-main"><div class="package-information"><div class="package-heading"><h2 title="${esc(item.name)}">${esc(item.name)}</h2>${item.pinned ? '<span class="pin-badge" title="已置顶">◆</span>' : ''}<span class="package-category">${esc(item.category || '未分类')}</span><span class="package-region ${item.region === 'overseas' ? 'overseas' : 'cn'}">${item.region === 'overseas' ? '海外服' : '国服'}</span><span class="pull-mode-badge ${item.pullMode === 'quick' ? 'quick' : item.pullMode === 'stable' ? 'stable' : 'unknown'}" title="${item.pullMode === 'quick' ? '快速拉取；外部包可在详情中手动标记' : item.pullMode === 'stable' ? '稳定拉取；外部包可在详情中手动标记' : '拉取方式未记录，可在详情中手动标记'}">${item.pullMode === 'quick' ? '快速包' : item.pullMode === 'stable' ? '稳定包' : '未标记'}</span><span class="build-time-label">${resource ? '最近提交时间' : '打包时间'}</span><strong class="build-time" title="${esc(metadata.error || '')}">${esc(buildTimeText)}</strong></div><div class="package-state-row">${updateStatus}${cleanupStatus}${runStatus}<label class="row-auto"><span>自动更新</span><span class="switch"><input type="checkbox" data-auto-id="${esc(item.id)}" ${item.autoUpdate ? 'checked' : ''}><i></i></span></label></div><div class="package-meta">${resource ? '' : `<span>版本&nbsp; ${esc(metadata.version || '待获取')}</span>`}<span>r${esc(metadata.revision || '—')}</span><span class="package-path" title="${esc(item.folder)}">${esc(item.folder)}</span></div></div><div class="package-actions"><div class="package-primary-actions">${resource ? resourceAction : `${updateAction}<button class="btn" data-act="multi-launch" data-id="${esc(item.id)}" ${task || starting || !item.checkedOut || !item.executable ? 'disabled' : ''}>多开</button><button class="btn primary" data-act="launch" data-id="${esc(item.id)}" ${task || starting || !item.checkedOut || !item.executable ? 'disabled' : ''}>启动</button>`}</div><div class="package-secondary-actions"><button class="btn icon" data-act="open" data-id="${esc(item.id)}" title="打开目录" aria-label="打开目录">${svgIcon('folder')}</button><button class="btn icon" data-act="edit-package" data-id="${esc(item.id)}" title="${resource ? '资源详情' : '包体详情'}" aria-label="${resource ? '资源详情' : '包体详情'}" ${task ? 'disabled' : ''}>${svgIcon('details')}</button><button class="btn icon drag-handle" draggable="true" data-drag-id="${esc(item.id)}" data-act="package-menu" data-id="${esc(item.id)}" title="更多操作；拖动可调整包体顺序" aria-label="更多操作" aria-haspopup="menu" aria-expanded="${contextMenu?.id === item.id}">${svgIcon('grip')}</button></div></div></div>

    ${failure}<div class="package-commit-footer"><div class="commit-summary"><span>${svgIcon('clock')} 最近提交</span>${commitSummary}</div><button class="btn commit-toggle" data-act="toggle-commits" data-id="${esc(item.id)}" aria-expanded="${openCommits}" title="${openCommits ? '收起提交记录' : '展开提交记录'}">${openCommits ? '⌃' : '⌄'}</button></div>${openCommits ? `<ol class="commit-list">${commitRows}</ol>` : ''}</article>`;
}
function packages() {
  const all = local();
  const updatingIds = new Set(state.jobs.filter((task) => task.action === 'update' && task.state === 'running').map((task) => task.id));
  const items = all.filter((item) => (category === '全部' || (item.category || '未分类') === category) && (pullFilter === 'all' || (item.pullMode || 'unknown') === pullFilter) && `${item.name} ${item.folder}`.toLowerCase().includes(search.toLowerCase()) && (packageFilter === 'all' || (packageFilter === 'updates' && item.updateCheck?.state === 'available') || (packageFilter === 'running' && state.instances.some((instance) => instance.packageId === item.id && ['running', 'stopping'].includes(instance.state))) || (packageFilter === 'updating' && updatingIds.has(item.id))));
  const tabs = cats().map((name) => `<button class="tab ${name === category ? 'active' : ''}" data-cat="${esc(name)}">${esc(name)} <span>${all.filter((item) => name === '全部' || (item.category || '未分类') === name).length}</span></button>`).join('');
  const svnPackages = all;
  const enabled = svnPackages.filter((item) => item.autoUpdate).length;
  const choices = [['all', '全部'], ['updates', '有更新'], ['running', '运行中'], ['updating', '更新中']];
  const pullChoices = [['all', '全部包体'], ['stable', '稳定拉取'], ['quick', '快速拉取']];
  if (all.some((item) => !['stable', 'quick'].includes(item.pullMode))) pullChoices.push(['unknown', '未识别']);
  const pullSelect = '<label class="pull-filter"><span>选择包体</span><select id="pull-filter" aria-label="选择包体拉取方式">' + pullChoices.map(([key, label]) => `<option value="${key}" ${pullFilter === key ? 'selected' : ''}>${label}</option>`).join('') + '</select></label>';
  const counts = { updates: all.filter((item) => item.updateCheck?.state === 'available').length, running: state.instances.filter((instance) => ['running', 'stopping'].includes(instance.state)).length, updating: all.filter((item) => updatingIds.has(item.id)).length };
  const sortSelect = '<label class="sort-filter"><select id="sort-mode" aria-label="排序方式"><option value="manual" ' + (sortMode === 'manual' ? 'selected' : '') + '>手动排序</option><option value="priority" ' + (sortMode === 'priority' ? 'selected' : '') + '>按更新优先级</option><option value="name" ' + (sortMode === 'name' ? 'selected' : '') + '>按名称</option></select></label>';
  const filterBar = '<div class="package-filters"><div class="filter-main">' + pullSelect + '<div class="filter-choices">' + choices.map(([key, label]) => '<button class="filter-choice ' + (packageFilter === key ? 'active' : '') + '" data-package-filter="' + key + '" aria-pressed="' + (packageFilter === key) + '">' + filterIcon(key) + '<span>' + label + '</span>' + (key === 'all' ? '' : '<span class="filter-count">' + counts[key] + '</span>') + '</button>').join('') + '</div>' + (category !== '全部' || pullFilter !== 'all' || packageFilter !== 'all' || search ? '<button class="filter-clear" data-act="clear-filters">清除筛选</button>' : '') + '</div>' + sortSelect + '</div>';
  return `<div class="package-tools"><label class="package-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.5"/><path d="m16 16 4.5 4.5"/></svg><input id="search" type="search" placeholder="搜索包体" aria-label="搜索包体" value="${esc(search)}"></label><div class="package-tool-actions"><button class="btn" data-act="manage-packages">管理</button><button class="btn primary" data-act="pull">拉取包体</button></div></div><div class="toolbar package-toolbar"><div class="tabs">${tabs}</div></div>` + filterBar + (items.length ? `<div class="package-list">${items.map(card).join('')}</div>` : all.length ? blank('没有匹配的包体', '试试其他分类或搜索词。') : blank('还没有本地包体', '可点击上方“拉包”，或到管理中扫描本地包体。'));
}
function packageSettings(resource = false) {
  const label = resource ? '资源' : '包体';
  const scoped = state.packages.filter((item) => (item.kind === 'resource') === resource);
  const presets = state.presets.filter((item) => (item.kind === 'resource') === resource);
  const managementSearch = resource ? resourceManagement.search : settingsSearch;
  const expanded = resource ? resourceManagement.expanded : presetsExpanded;
  const drivesSelected = resource ? resourceManagement.drives : selectedScanDrives;
  const scanning = scanRunning && scanKind === (resource ? 'resource' : 'package');
  const localRows = scoped.filter((item) => `${item.name} ${item.folder} ${item.category || ''}`.toLowerCase().includes(managementSearch.toLowerCase())).map((item) => {
    const mode = resource ? (item.sourceType === 'local' ? '本地' : 'SVN') : item.pullMode === 'stable' ? '稳定' : item.pullMode === 'quick' ? '快速' : '未记录';
    return `<div class="manage-row"><div class="manage-main"><span class="manage-mode ${esc(item.pullMode || 'unknown')}">${mode}</span><div><span class="manage-title"><strong>${esc(item.name)}</strong><span>${esc(item.category || '未分类')}</span><span class="package-region ${item.region === 'overseas' ? 'overseas' : 'cn'}">${item.region === 'overseas' ? '海外服' : '国服'}</span>${item.sourceType === 'sync' ? '<span>同步包</span>' : ''}</span><small title="${esc(item.folder)}">${esc(item.folder)}</small></div></div><label class="switch" title="自动检查并更新"><input type="checkbox" data-auto-id="${esc(item.id)}" ${item.autoUpdate ? 'checked' : ''} ${item.checkedOut && item.sourceType !== 'local' ? '' : 'disabled'}><i></i></label><button class="btn icon" data-act="open" data-id="${esc(item.id)}" title="打开目录" aria-label="打开目录"></button><button class="btn icon" data-act="edit-package" data-id="${esc(item.id)}" title="编辑${label}" aria-label="编辑${label}"></button><button class="btn icon" data-act="remove-package" data-id="${esc(item.id)}" title="从列表移除" aria-label="从列表移除">×</button></div>`;
  }).join('');
  const presetRows = presets.map((item) => `<tr><td><strong>${esc(item.name)}</strong><small>${item.pending || !item.url ? '地址待填写' : esc(item.url)}</small><small>${esc(item.folder || '拉取时选择本地目录')}</small></td><td>${esc(item.category || '未分类')}<small>${esc(item.region === 'overseas' ? '海外' : '国服')}</small></td><td class="actions"><button class="btn" data-act="pull-preset" data-id="${esc(item.id)}">拉取</button><button class="btn" data-act="edit-preset" data-id="${esc(item.id)}">编辑</button></td></tr>`).join('');
  const actions = `<button class="btn primary" data-act="${resource ? 'resource-pull' : 'pull'}">拉取${label}</button>`;
  const drives = scanDrives.map((drive) => `<label class="scan-drive"><input type="checkbox" data-scan-drive="${esc(drive)}" ${drivesSelected.has(drive) ? 'checked' : ''} ${scanning ? 'disabled' : ''}><span>${esc(drive)}</span></label>`).join('');
  const scanStatus = scanning ? `<div class="scan-inline-status" role="status"><span class="status-spinner"></span><span>正在扫描：已遍历 <strong id="scan-count">${scanProgress?.scanned || 0}</strong> 个目录，找到 <strong id="scan-found">${scanProgress?.found || 0}</strong> 个${label}</span><button class="btn" data-act="cancel-scan">停止</button><small class="scan-inline-path" id="scan-path" title="${esc(scanProgress?.current || '')}">${esc(scanProgress?.current || '')}</small></div>` : '';
  return head(`${label}管理`, `${scoped.length} 个${label}`, actions) + (!state.svn ? '<div class="notice">未找到 svn.exe，SVN 工作副本无法识别；同步包仍可扫描。</div>' : '') + `<section class="manage-panel"><div class="scan-controls"><span>扫描磁盘</span><div class="scan-drives">${drives || '<small>正在读取磁盘…</small>'}</div><button class="btn" data-act="${resource ? 'resource-scan' : 'scan'}" ${scanning || !drivesSelected.size ? 'disabled' : ''}>扫描磁盘</button><button class="btn" data-act="${resource ? 'resource-scan-folder' : 'scan-folder'}" ${scanning ? 'disabled' : ''}>选择目录扫描</button></div>${scanStatus}<div class="manage-search"><label class="manage-search-field"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.5"/><path d="m16 16 4.5 4.5"/></svg><input id="${resource ? 'resource-settings-search' : 'settings-search'}" type="search" placeholder="搜索${label}或目录" value="${esc(managementSearch)}" aria-label="搜索${label}或目录"></label></div>${localRows || `<div class="manage-empty">${scoped.length ? `没有匹配的${label}。` : `还没有导入本地${label}。点击扫描开始识别本地${label}。`}</div>`}</section><section class="section preset-section"><button class="preset-toggle" data-act="toggle-presets" aria-expanded="${expanded}"><span class="preset-toggle-chevron">${expanded ? '⌄' : '›'}</span><span class="preset-toggle-text"><strong>拉取预设</strong><small>维护 SVN 地址与本地目录；拉取${label}时在弹窗中选择</small></span><span class="preset-toggle-count">${presets.length} 个${label}</span></button>${expanded ? `<div class="preset-groups"><div class="preset-group-head"><h3>${label}预设</h3><button class="btn" data-act="${resource ? 'new-resource-preset' : 'new-preset'}">添加预设</button></div>${presetRows ? `<table class="table"><thead><tr><th>${label}预设</th><th>分类 / 地区</th><th>操作</th></tr></thead><tbody>${presetRows}</tbody></table>` : `<div class="manage-empty">还没有${label}预设。</div>`}</div>` : ''}</section>`;
}
function formatSpeed(value) {
  const speed = Number(value || 0);
  if (!speed) return '';
  if (speed >= 1024 * 1024) return (speed / 1024 / 1024).toFixed(1) + ' MB/s';
  if (speed >= 1024) return Math.round(speed / 1024) + ' KB/s';
  return speed + ' B/s';
}
function transferProgress(item) {
  if (item.state === 'done') return 100;
  if (Number(item.totalBytes) > 0) return Math.min(99, Math.round(Number(item.bytes || 0) / Number(item.totalBytes) * 100));
  if (Number(item.total) > 0) return Math.min(99, Math.round(Number(item.processed || 0) / Number(item.total) * 100));
  return null;
}
function transferRegion(pack) {
  return pack ? `<span class="package-region ${pack.region === 'overseas' ? 'overseas' : 'cn'}">${pack.region === 'overseas' ? '海外服' : '国服'}</span>` : '';
}
function transferRows(items, current) {
  const labels = { running: '更新中', canceling: '取消中', done: '已更新', canceled: '已取消', failed: '失败', interrupted: '已中断' };
  return items.map((item) => {
    const open = expandedTransfers.has(item.id);
    const speed = formatSpeed(item.speed);
    const progress = transferProgress(item);
    const pack = state.packages.find((entry) => entry.id === item.packageId);
    if (current) {
      const mode = item.mode || pack?.pullMode || 'unknown';
      const modeText = mode === 'quick' ? '快速包' : mode === 'stable' ? '稳定包' : '未标记';
      const actionText = ({ checkout: '拉取中', update: '更新中', rollback: '回退中', cleanup: '清理中', repair: '修复中' })[item.action] || '处理中';
      const size = item.totalBytes > 0 ? `${formatBytes(item.bytes || 0)} / 共 ${formatBytes(item.totalBytes)}` : item.bytes > 0 ? `已下载 ${formatBytes(item.bytes)}` : item.total > 0 ? `已处理 ${item.processed || 0} / 共 ${item.total} 项` : '等待传输数据';
      return `<article class="current-task ${esc(item.state)}" data-transfer-id="${esc(item.id)}">
        <div class="current-task-head"><i class="download-ring" aria-hidden="true"></i><div class="current-task-identity"><div><h2>${esc(item.packageName)}</h2>${pack?.category ? `<span class="package-category">${esc(pack.category)}</span>` : ''}${transferRegion(pack)}<span class="task-mode ${esc(mode)}">${modeText}</span></div><p title="${esc(pack?.folder)}">${esc(pack?.folder || '包体已从列表移除')}</p></div><div class="current-task-actions"><span class="current-task-state">${item.state === 'canceling' ? '终止中' : actionText}</span><button class="btn" data-act="show-transfer-log" data-id="${esc(item.id)}">查看输出</button><button class="task-cancel" data-act="cancel" data-id="${esc(item.packageId)}" ${item.state === 'canceling' ? 'disabled' : ''}>${item.state === 'canceling' ? '终止中' : '终止'}</button></div></div>
        <div class="current-task-metrics"><span>${speed ? (mode === 'quick' ? '平均速度 ' : 'SVN 报告速度 ') + speed : mode === 'stable' ? 'SVN 正在处理文件' : '等待速度数据'}</span><strong>${progress === null ? '处理中' : progress + '%'}</strong></div>
        <div class="download-bar ${progress === null ? 'pending' : ''}" role="progressbar" aria-label="${esc(item.packageName)}进度" aria-valuemin="0" aria-valuemax="100" ${progress === null ? '' : `aria-valuenow="${progress}"`}><i style="width:${progress ?? 100}%"></i></div>
        <div class="current-task-size">${esc(size)}</div><div class="current-task-output"><span title="${esc(item.message)}">${esc(item.message || '正在连接 SVN…')}</span><small>已处理 ${esc(item.processed || 0)} 项</small></div>
      </article>`;
    }
    return `<article class="history-record ${esc(item.state)} ${open ? 'open' : ''}">
      <button class="history-summary" data-act="toggle-transfer" data-id="${esc(item.id)}" aria-expanded="${open}">
        <i class="${['running', 'canceling'].includes(item.state) ? 'download-ring' : 'history-mark'}" aria-hidden="true"></i>
        <span class="transfer-identity"><strong>${esc(item.packageName)}</strong>${transferRegion(pack)}</span>
        <span class="history-state">${esc(labels[item.state] || item.state)}</span>
        <time>${esc(dateTime(item.finishedAt || item.startedAt) || '')}</time>
        <b aria-hidden="true">${open ? '⌃' : '⌄'}</b>
      </button>
      ${open ? `<div class="history-detail">
        <div><span>${speed || (current ? '等待传输数据' : '无速度数据')}</span><strong>${progress === null ? '已处理 ' + esc(item.processed || 0) + ' 项' : progress + '%'}</strong></div>
        <div class="download-bar ${progress === null ? 'pending' : ''}" role="progressbar" aria-label="${esc(item.packageName)}历史进度" aria-valuemin="0" aria-valuemax="100" ${progress === null ? '' : `aria-valuenow="${progress}"`}><i style="width:${progress ?? 100}%"></i></div>
        <pre class="history-log">${esc(transferLogs.get(item.id) ?? '正在读取日志…')}</pre>
      </div>` : ''}
    </article>`;
  }).join('');
}
function formatBytes(bytes) {
  for (const [scale, unit] of [[1024 ** 3, 'GB'], [1024 ** 2, 'MB'], [1024, 'KB']]) if (bytes >= scale) return (bytes / scale).toFixed(1) + ' ' + unit;
  return bytes + ' B';
}
function queueTier(priority) {
  return priority < 0 ? '已提前' : priority === 0 ? '新拉取' : priority === 1 ? '快速包' : '稳定包';
}
function queuedEntries() {
  const activeIds = new Set(state.jobs.map((item) => item.id));
  const queued = state.jobs.filter((item) => item.state === 'queued').map((item) => {
    const priority = Number.isFinite(item.priority) ? item.priority : 2;
    const pack = state.packages.find((entry) => entry.id === item.id);
    return { id: item.id, kind: 'queued', label: '等待下载', priority, tier: item.prioritized ? '已提前' : item.action === 'checkout' ? '新拉取' : pack?.pullMode === 'quick' || pack?.sourceType === 'sync' ? '快速包' : '稳定包' };
  });
  const pending = state.packages.filter((item) => item.kind !== 'resource' && !activeIds.has(item.id) && !dismissedPendingQueue.has(item.id) && item.checkedOut && ['available', 'queued', 'incomplete'].includes(item.updateCheck?.state)).map((item) => {
    const priority = item.pullMode === 'quick' || item.sourceType === 'sync' ? 1 : 2;
    return { id: item.id, kind: 'pending', priority, tier: queueTier(priority), label: item.updateCheck.state === 'incomplete' ? '待继续更新' : item.updateCheck.state === 'queued' ? '等待更新' : '有更新待处理' };
  });
  const queueOrder = state.queueOrder?.length ? state.queueOrder : queued.slice().sort((a, b) => a.priority - b.priority).map((entry) => entry.id);
  const pendingOrder = state.pendingOrder || [];
  const packageOrder = state.packages.filter((item) => item.kind !== 'resource').map((item) => item.id);
  queued.sort((a, b) => queueOrder.indexOf(a.id) - queueOrder.indexOf(b.id));
  pending.sort((a, b) => {
    const rank = (entry) => pendingOrder.includes(entry.id) ? pendingOrder.indexOf(entry.id) : pendingOrder.length + packageOrder.indexOf(entry.id);
    return rank(a) - rank(b);
  });
  return [...queued, ...pending];
}
function transfers() {
  const current = state.transfers.filter((item) => ['running', 'canceling'].includes(item.state));
  const queued = queuedEntries();
  const history = state.transfers.filter((item) => !['running', 'canceling'].includes(item.state));
  const items = downloadTab === 'history' ? history : current;
  const rows = transferRows(items, downloadTab !== 'history');
  const logItem = state.transfers.find((item) => item.id === transferLogId);
  const events = (logItem?.events || []).slice(-80);
  const speed = formatSpeed(logItem?.speed);
  const log = logItem ? `<div class="modal-overlay"><div class="modal log-modal"><div class="modal-head"><div><h2>${esc(logItem.packageName)}</h2><p>已处理 ${esc(logItem.processed || 0)} 项</p></div><button class="btn icon" data-act="close-log">×</button></div><div class="log-summary"><span>${speed || '无速度数据'}</span><strong>${transferProgress(logItem) === null ? '处理中' : transferProgress(logItem) + '%'}</strong></div><div class="log-view">${events.map((entry) => `<div>${esc(entry.message)}</div>`).join('') || '<div>暂无输出</div>'}</div><div class="modal-foot"><button class="btn" data-act="close-log">关闭</button>${logItem.state === 'running' ? `<button class="btn danger" data-act="cancel" data-id="${esc(logItem.packageId)}">终止更新</button>` : ''}</div></div></div>` : '';
  const waiting = queued.map((entry, index) => {
    const pack = state.packages.find((item) => item.id === entry.id);
    const checked = selectedQueue.has(entry.id);
    return `<article class="queued-task${checked ? ' selected' : ''}" data-queue-id="${esc(entry.id)}" data-queue-kind="${entry.kind}"><button class="queue-drag" draggable="true" data-queue-drag="${esc(entry.id)}" aria-label="拖动调整 ${esc(pack?.name || '包体')} 的排队顺序" title="拖动调整排队顺序">${svgIcon('grip')}</button><label class="queue-check" title="选择该任务"><input type="checkbox" data-queue-select="${esc(entry.id)}" ${checked ? 'checked' : ''} aria-label="选择 ${esc(pack?.name || '包体')}"></label><span class="queue-position">${index + 1}</span><div><span class="transfer-identity"><strong>${esc(pack?.name || '包体')}</strong>${pack?.category ? `<span class="package-category">${esc(pack.category)}</span>` : ''}${transferRegion(pack)}</span><small title="${esc(pack?.folder || '')}">${esc(pack?.folder || '')}</small></div><span class="queue-tier">${entry.tier}</span><span class="queued-task-state">${entry.label}</span><button class="queue-btn primary" data-act="queue-prioritize" data-id="${esc(entry.id)}">优先处理</button>${entry.kind === 'queued' ? `<button class="queue-btn" data-act="cancel" data-id="${esc(entry.id)}">取消排队</button>` : `<button class="queue-btn" data-act="queue-dismiss" data-id="${esc(entry.id)}">取消排队</button>`}</article>`;
  }).join('');
  const selectedCount = [...selectedQueue].filter((id) => queued.some((entry) => entry.id === id)).length;
  const queueTools = `<div class="queue-tools"><span>共 ${queued.length} 项</span><button class="queue-btn" data-act="queue-select-all">${selectedCount && selectedCount === queued.length ? '清空选择' : '全选'}</button><span id="queue-selected-count">已选 ${selectedCount} 项</span><button class="queue-btn primary" data-act="queue-prioritize-selected" ${selectedCount ? '' : 'disabled'}>优先处理选中</button></div>`;
  return `<div class="download-tabs"><button class="${downloadTab === 'current' ? 'active' : ''}" data-download-tab="current">当前任务 ${current.length + queued.length}</button><button class="${downloadTab === 'history' ? 'active' : ''}" data-download-tab="history">历史 ${history.length}</button></div>${downloadTab === 'current' ? `<div class="history-list">${rows || (!queued.length ? '<div class="download-empty">暂无记录</div>' : '')}</div>${queued.length ? `<section class="queued-list"><h2>排队中 · ${queued.length}</h2>${queueTools}${waiting}</section>` : ''}` : `<div class="history-list">${rows || '<div class="download-empty">暂无记录</div>'}</div>`}` + log;
}
function accounts() {
  const editIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L9 17l-4 1 1-4 10.5-10.5Z"/></svg>';
  const deleteIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v6m4-6v6"/></svg>';
  const rows = state.accounts.map((item) => `<div class="account-row"><div class="account-row-main" title="用户名：${esc(item.username)}"><strong>${esc(item.username)}</strong><span aria-label="${item.hasPassword ? '密码已保存' : '未设置密码'}">${item.hasPassword ? '••••••••' : '未设置密码'}</span></div><div class="account-row-actions"><button type="button" class="account-icon-button" data-act="edit-account" data-id="${esc(item.id)}" title="编辑账号" aria-label="编辑 ${esc(item.username)}">${editIcon}</button><button type="button" class="account-icon-button" data-act="remove-account" data-id="${esc(item.id)}" title="删除账号" aria-label="删除 ${esc(item.username)}">${deleteIcon}</button></div></div>`).join('');
  return head('账号管理', '按用户名和密码管理；单开默认使用第一个账号，多开按账号池顺序对应窗口', `<button class="btn primary" data-act="new-account">添加账号</button>`) + (rows ? `<div class="account-list">${rows}</div>` : blank('还没有账号', '账号池为空时，启动不会填写账号密码。'));
}
function instances() {
  const rows = state.instances.map((item) => `<tr><td><strong>${esc(item.packageName)}</strong><small>PID ${esc(item.pid || '-')}</small></td><td>${esc(item.accountName)}</td><td>${esc(({ running: '运行中', stopping: '停止中', exited: '已退出', failed: '启动失败' })[item.state] || item.state)}${item.windowStatus ? `<small>${esc(item.windowStatus)}</small>` : ''}</td><td class="actions">${item.state === 'running' ? `<button class="btn" data-act="stop-instance" data-id="${esc(item.id)}">停止</button>` : ''}</td></tr>`).join('');
  return head('运行实例', '已启动的应用进程') + (rows ? `<div class="section"><table class="table"><thead><tr><th>包体</th><th>账号</th><th>状态</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div>` : blank('暂无运行实例', '启动包体后，这里会显示实例状态。'));
}
function settings() {
  const tabs = [['general', '通用'], ['accounts', '账号管理'], ['packages', '包体管理'], ['resources', '资源管理'], ['ota', 'OTA 更新']];
  const menu = '<div class="settings-tabs">' + tabs.map(([key, label]) => '<button class="settings-tab ' + (settingsTab === key ? 'active' : '') + '" data-settings-tab="' + key + '">' + settingsIcon(key) + '<span>' + label + '</span></button>').join('') + '</div>';
  const general = generalSettings();
  const host = state.otaHost || {};
  const otaStatus = otaMessage || (state.otaUrl ? '可检查应用新版本' : '请填写 OTA 更新地址');
  const otaError = /无法连接|检查失败|下载失败|不可用|启动失败/.test(otaMessage);
  const ota = head('OTA 更新', '内网应用更新') + `<section class="ota-settings-card" aria-label="OTA 更新设置">
    <div class="ota-server-block">
      <div class="ota-server-heading"><label for="ota-url">更新服务器</label><button type="button" class="ota-edit-button" data-act="ota-edit-url">✎ 修改</button></div>
      <form id="ota-form" novalidate><input id="ota-url" name="otaUrl" type="url" aria-describedby="settings-ota-error" aria-invalid="${Boolean(settingsErrors.otaUrl)}" placeholder="http://内网服务器地址:端口" value="${esc(settingsDraft.otaUrl ?? state.otaUrl ?? '')}"><small class="preference-error" id="settings-ota-error" role="status">${esc(settingsErrors.otaUrl || '')}</small></form>
    </div>
    <div class="ota-update-row"><div><span class="ota-state-title">${esc(otaStatus)}</span><small>当前 v${esc(state.appVersion || '0.2.0')}</small></div><div class="ota-card-actions"><button type="button" class="btn" data-act="ota-check" ${!state.otaUrl || otaBusy ? 'disabled' : ''}>${otaBusy && otaPhase === 'checking' ? '正在检查…' : '检查更新'}</button></div></div>
    <div class="ota-host-row"><span>本机更新服务：<strong>${host.status === 'running' ? '运行中' : host.error ? '启动失败' : '未启动'}</strong>${host.enabled && host.status === 'running' ? ' · ' + esc((() => { try { return new URL(state.otaUrl).origin; } catch { return ''; } })()) : ''}</span><div class="ota-card-actions"><button type="button" class="btn" data-act="ota-host-toggle" ${!state.otaUrl ? 'disabled' : ''}>${host.enabled ? '停止服务' : '启动服务'}</button><button type="button" class="btn" data-act="ota-host-publish" ${host.status !== 'running' ? 'disabled' : ''}>选择并发布新版 EXE</button></div></div>
    <p class="ota-card-feedback${otaError ? ' error' : ''}" role="status">${esc(otaMessage || '需要在本机发布更新时，启动服务并选择新版 EXE；其他电脑只需检查更新。修改地址后自动保存。')}</p>
  </section>`;
  const content = settingsTab === 'accounts' ? accounts() : settingsTab === 'packages' ? packageSettings() : settingsTab === 'resources' ? packageSettings(true) : settingsTab === 'ota' ? ota : general;
  return menu + '<div class="settings-content">' + content + '</div>';
}

let transferRenderKey = '';
function currentTransferShape() {
  const current = state.transfers.filter((item) => ['running', 'canceling'].includes(item.state));
  const queued = queuedEntries();
  const history = state.transfers.filter((item) => !['running', 'canceling'].includes(item.state));
  return JSON.stringify({ tab: downloadTab, current: current.map((item) => `${item.id}:${item.state}`), queued: queued.map((item) => `${item.id}:${item.kind}:${item.label}`), selected: [...selectedQueue].sort(), expanded: [...expandedTransfers].sort(), history: history.map((item) => `${item.id}:${item.state}`), log: transferLogId });
}
function updateTransferCards() {
  if (page !== 'transfers' || downloadTab !== 'current' || !root.querySelector('.page-transfers')) return false;
  const key = currentTransferShape();
  if (!transferRenderKey || key !== transferRenderKey) return false;
  for (const item of state.transfers.filter((entry) => ['running', 'canceling'].includes(entry.state))) {
    const card = root.querySelector(`[data-transfer-id="${CSS.escape(item.id)}"]`);
    if (!card) return false;
    const pack = state.packages.find((entry) => entry.id === item.packageId);
    const mode = item.mode || pack?.pullMode || 'unknown';
    const progress = transferProgress(item);
    const speed = formatSpeed(item.speed);
    const size = item.totalBytes > 0 ? `${formatBytes(item.bytes || 0)} / 共 ${formatBytes(item.totalBytes)}` : item.bytes > 0 ? `已下载 ${formatBytes(item.bytes)}` : item.total > 0 ? `已处理 ${item.processed || 0} / 共 ${item.total} 项` : '等待传输数据';
    const stateNode = card.querySelector('.current-task-state');
    if (stateNode) stateNode.textContent = item.state === 'canceling' ? '终止中' : ({ checkout: '拉取中', update: '更新中', rollback: '回退中', cleanup: '清理中', repair: '修复中' })[item.action] || '处理中';
    const metrics = card.querySelector('.current-task-metrics');
    if (metrics) { const label = metrics.querySelector('span'); const value = metrics.querySelector('strong'); if (label) label.textContent = speed ? (mode === 'quick' ? '平均速度 ' : 'SVN 报告速度 ') + speed : mode === 'stable' ? 'SVN 正在处理文件' : '等待速度数据'; if (value) value.textContent = progress === null ? '处理中' : `${progress}%`; }
    const bar = card.querySelector('.download-bar');
    if (bar) { bar.classList.toggle('pending', progress === null); if (progress === null) bar.removeAttribute('aria-valuenow'); else bar.setAttribute('aria-valuenow', String(progress)); const fill = bar.querySelector('i'); if (fill) fill.style.width = `${progress ?? 100}%`; }
    const sizeNode = card.querySelector('.current-task-size'); if (sizeNode) sizeNode.textContent = size;
    const output = card.querySelector('.current-task-output'); if (output) { const message = item.message || '正在连接 SVN…'; const text = output.querySelector('span'); const count = output.querySelector('small'); if (text) { text.textContent = message; text.title = message; } if (count) count.textContent = `已处理 ${item.processed || 0} 项`; }
    const cancel = card.querySelector('[data-act="cancel"]'); if (cancel) { cancel.disabled = item.state === 'canceling'; cancel.textContent = item.state === 'canceling' ? '终止中' : '终止'; }
    card.className = `current-task ${item.state}`;
  }
  return true;
}
function generalSettings() {
  const value = { startupCheck: true, autoCheck: true, updateIntervalSeconds: 600, theme: 'system', ...state.settings, otaUrl: state.otaUrl || '', ...settingsDraft };
  const toggle = (name, title, description = '') => `<div class="preference-row"><div class="preference-label"><label for="setting-${name}">${title}</label>${description ? `<small>${description}</small>` : ''}</div><label class="preference-switch"><input id="setting-${name}" name="${name}" type="checkbox" role="switch" aria-label="${title}" ${value[name] ? 'checked' : ''}><span aria-hidden="true"></span></label></div>`;
  const group = (title, content) => `<section class="general-settings-group"><h2>${title}</h2><div class="preference-card">${content}</div></section>`;
  const choice = (name, entries) => entries.map(([key, label]) => `<option value="${key}" ${String(value[name]) === key ? 'selected' : ''}>${label}</option>`).join('');
  const startup = toggle('launchAtLogin', '开机启动', '登录 Windows 后自动打开应用') + toggle('startupCheck', '启动时检查包体', '打开应用时检查包体，有新内容才自动更新');
  const closing = `<div class="preference-row"><label for="close-to-tray">关闭按钮</label><select id="close-to-tray" name="closeToTray" aria-label="关闭按钮行为"><option value="tray" ${value.closeToTray ? 'selected' : ''}>隐藏到托盘</option><option value="quit" ${value.closeToTray ? '' : 'selected'}>退出应用</option></select></div>`;
  const updates = toggle('autoCheck', '自动检查', '按设定间隔检查包体，有新内容才自动更新') + `<div class="preference-row preference-interval"><label for="update-interval">检查间隔</label><div class="preference-interval-control"><input id="update-interval" name="updateIntervalSeconds" type="number" min="1" max="86400" step="1" inputmode="numeric" aria-label="检查间隔（秒）" aria-describedby="update-interval-error" aria-invalid="${Boolean(settingsErrors.updateIntervalSeconds)}" value="${esc(value.updateIntervalSeconds)}"><span>秒</span></div><small class="preference-error" id="update-interval-error" role="status">${esc(settingsErrors.updateIntervalSeconds || '')}</small></div>`;
  const appearance = `<div class="preference-row"><label for="app-theme">应用主题</label><select id="app-theme" name="theme">${choice('theme', [['system', '跟随系统'], ['light', '浅色主题'], ['dark', '深色主题']])}</select></div>`;
  return `<form id="general-settings" class="general-settings" novalidate>${group('启动', startup)}${group('窗口', closing)}${group('包体更新', updates)}${group('外观', appearance)}<div class="preferences-footer"><span>PackageHub v${esc(state.appVersion || '0.2.0')}</span><span class="preferences-save-state" role="status">${settingsPending.size ? '正在保存…' : Object.keys(settingsErrors).length ? '请检查设置项' : '更改自动保存'}</span></div></form>`;
}

function settingsFieldError(name, message) {
  if (message) settingsErrors[name] = message; else delete settingsErrors[name];
  const input = root.querySelector(`#general-settings [name="${name}"], #ota-form [name="${name}"]`);
  if (input) input.setAttribute('aria-invalid', String(Boolean(message)));
  const error = document.getElementById(name === 'otaUrl' ? 'settings-ota-error' : 'update-interval-error');
  if (error && ['otaUrl', 'updateIntervalSeconds'].includes(name)) error.textContent = message || '';
}

function queueSettingSave(name) {
  clearTimeout(settingsTimers.get(name));
  settingsTimers.delete(name);
  if (!(name in settingsDraft)) return;
  const raw = settingsDraft[name];
  let value = raw;
  if (name === 'updateIntervalSeconds') {
    value = Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > 86400) { settingsFieldError(name, '请输入 1 至 86400 的整数秒'); return; }
  }
  if (name === 'otaUrl') {
    value = String(raw).trim();
    if (value) {
      try { const url = new URL(value); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) throw new Error(); }
      catch { settingsFieldError(name, '请填写完整的 HTTP(S) 服务器地址和端口'); return; }
    }
  }
  settingsFieldError(name, '');
  if (settingsPending.get(name)?.value === value) return;
  const current = name === 'otaUrl' ? state.otaUrl || '' : state.settings?.[name];
  if (!settingsPending.has(name) && value === current) { delete settingsDraft[name]; return; }
  const pending = { value };
  settingsPending.set(name, pending);
  const label = root.querySelector('.preferences-save-state');
  if (label) label.textContent = '正在保存…';
  settingsSaveQueue = settingsSaveQueue.then(async () => {
    let checkNewUrl = false;
    try {
      const saved = await window.packageApp.saveSettings({ [name]: value });
      const { otaUrl, ...preferences } = saved;
      state.settings = preferences;
      state.otaUrl = otaUrl;
      if (name === 'otaUrl') { otaResult = null; otaDownloaded = ''; otaMessage = ''; otaPanelOpen = false; checkNewUrl = Boolean(otaUrl); }
      if (settingsPending.get(name) === pending && settingsDraft[name] === raw) delete settingsDraft[name];
      notice('保存成功');
    } catch (error) {
      if (settingsPending.get(name) === pending) {
        settingsFieldError(name, error.message.replace(/^Error invoking remote method '[^']+': Error: /, ''));
        if (settingsDraft[name] === raw && !['otaUrl', 'updateIntervalSeconds'].includes(name)) delete settingsDraft[name];
      }
      notice('保存失败：' + error.message, true);
    } finally {
      if (settingsPending.get(name) === pending) settingsPending.delete(name);
      render();
      if (checkNewUrl) void checkProgramUpdate(true);
    }
  });
}

function editSetting(element, immediate = false) {
  const name = element.name;
  if (!name) return;
  settingsDraft[name] = element.type === 'checkbox' ? element.checked : name === 'closeToTray' ? element.value === 'tray' : element.value;
  settingsFieldError(name, '');
  if (name === 'theme') applyAppearance();
  clearTimeout(settingsTimers.get(name));
  if (immediate) queueSettingSave(name);
  else settingsTimers.set(name, setTimeout(() => queueSettingSave(name), 700));
}
let otaResult = null, otaMessage = '', otaDownloaded = '';
let otaBusy = false, otaPanelOpen = false, otaPhase = '', otaProgress = 0, otaLastCheckedAt = 0;
function refreshProgramUpdateChrome() {
  const anchor = document.querySelector('.app-update-anchor');
  if (anchor) anchor.innerHTML = `${programUpdateTrigger()}${programUpdateCard()}`;
}
async function checkProgramUpdate(quiet = false) {
  if (otaBusy || !state.otaUrl) return;
  otaBusy = true;
  otaPhase = 'checking';
  if (!quiet) { otaMessage = '正在检查更新…'; otaPanelOpen = true; }
  if (quiet) refreshProgramUpdateChrome(); else render();
  try {
    const result = await window.packageApp.checkUpdate();
    const previousVersion = otaResult?.available ? otaResult.version : '';
    if (otaResult?.version !== result.version) otaDownloaded = '';
    otaResult = result;
    otaMessage = result.available ? `发现新版本 ${result.version}` : '已是最新版本';
    if (result.available && result.version !== previousVersion) otaPanelOpen = true;
  } catch (error) {
    otaMessage = '暂时无法连接更新服务器，可稍后重试';
    if (!quiet) notice(error.message, true);
  } finally { otaLastCheckedAt = Date.now(); otaBusy = false; otaPhase = ''; if (quiet) refreshProgramUpdateChrome(); else render(); }
}
function programUpdateTrigger() {
  const available = Boolean(otaResult?.available);
  const busy = otaBusy && ['checking', 'downloading'].includes(otaPhase);
  const progress = otaPhase === 'downloading' && otaProgress ? `${otaProgress}%` : '0%';
  const title = !state.otaUrl ? '应用更新地址未设置' : available ? otaDownloaded ? '更新已下载，点击重启应用' : `发现新版本 ${otaResult.version}` : busy ? otaPhase === 'checking' ? '正在检查应用更新' : '正在下载应用更新' : '检查应用更新';
  return `<button type="button" class="app-update-trigger${available ? ' available' : ''}${busy ? ' busy' : ''}" data-act="ota-toggle" title="${esc(title)}" aria-label="${esc(title)}" aria-expanded="${otaPanelOpen}" aria-controls="app-update-card" style="--ota-progress:${progress}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 1-2.3-5.7"/><path d="M20 4v5h-5"/></svg>${available && !busy ? '<span class="app-update-dot" aria-hidden="true"></span>' : ''}</button>`;
}
function programUpdateCard() {
  if (!otaPanelOpen) return '';
  const available = Boolean(otaResult?.available);
  const action = !available ? `<button class="btn primary" data-act="ota-check" ${!state.otaUrl || otaBusy ? 'disabled' : ''}>${otaBusy ? '正在检查…' : '检查更新'}</button>` : otaDownloaded
    ? state.portableUpdate ? '<button class="btn primary" data-act="ota-install">安装并重启</button>' : '<button class="btn primary" data-act="ota-show-download">查看下载文件</button>'
    : `<button class="btn primary" data-act="ota-download" ${otaBusy ? 'disabled' : ''}>${otaBusy ? '正在下载…' : otaPhase === 'error' ? '重试下载' : '下载最新版本'}</button>`;
  const detail = !state.otaUrl ? '请先在设置中填写 OTA 更新地址。' : !state.portableUpdate && otaDownloaded ? '目录版无法原位更新。请运行下载的便携版，后续便可自动安装更新。' : otaMessage || (available ? `发现新版本 ${otaResult.version}` : '点击检查更新，或等待自动检查。');
  return `<aside id="app-update-card" class="app-update-card" role="status" aria-label="程序更新"><div class="app-update-heading"><span class="app-update-mark ${otaBusy ? 'spinning' : ''}">↻</span><div><strong>应用更新</strong><small>当前 v${esc(state.appVersion || '—')}${available ? ` · 最新 v${esc(otaResult.version)}` : ''}</small></div><button type="button" class="app-update-close" data-act="ota-later" aria-label="关闭更新面板">×</button></div><p class="ota-progress-text">${esc(detail)}</p>${otaBusy && otaPhase === 'downloading' ? `<div class="app-update-track"><span class="ota-progress-bar" style="width:${otaProgress}%"></span></div><small class="ota-progress-percent">${otaProgress ? otaProgress + '%' : '正在接收文件'}</small>` : ''}<div class="app-update-actions">${action}${available ? '<button class="btn" data-act="ota-later">稍后</button>' : ''}</div></aside>`;
}
function instanceModal() {
  const item = modal.item || {};
  const active = state.instances.filter((entry) => entry.packageId === item.id && ['running', 'stopping'].includes(entry.state));
  const rows = active.map((entry, index) => {
    const stopping = entry.state === 'stopping';
    const title = entry.windowNumber ? `客户端 ${esc(entry.windowNumber)}` : `客户端 ${index + 1}`;
    return `<div class="run-card"><span class="run-card-icon"></span><div class="run-card-main"><strong>${title} · ${esc(entry.accountName || '默认')}</strong><small>PID ${esc(entry.pid || '-')}</small><span>${stopping ? '正在关闭' : '运行中'}</span>${entry.windowStatus && (!entry.loginInputApplied || !entry.windowStatus.includes('已向登录窗口输入')) ? `<small title="${esc(entry.windowStatus)}">${esc(entry.windowStatus)}</small>` : ''}</div><div class="run-card-actions"><button class="btn" data-act="focus-instance" data-id="${esc(entry.id)}" ${stopping ? 'disabled' : ''}>切换</button><button class="btn danger" data-act="stop-instance" data-id="${esc(entry.id)}" ${stopping ? 'disabled' : ''}>× 关闭</button></div></div>`;
  }).join('');
  return `<div class="modal-overlay"><div class="modal run-modal" role="dialog" aria-modal="true"><div class="modal-head"><div><h2> ${esc(item.name || '运行进程')}</h2><p>运行中 ${active.length}</p></div><button class="btn icon" data-act="close" title="关闭">×</button></div><div class="run-list">${rows || '<div class="instance-empty">当前没有运行中的进程</div>'}</div></div></div>`;
}

function field(label, name, value, required = true, type = 'text') {
  return `<div class="field"><label for="field-${name}">${label}</label><input id="field-${name}" name="${name}" type="${type}" value="${esc(value)}" ${required ? 'required' : ''}></div>`;
}
function folderField(value, required = true) {
  return `<div class="field"><label for="field-folder">本地目录</label><div class="input-action"><input id="field-folder" name="folder" value="${esc(value)}" ${required ? 'required' : ''}><button type="button" class="btn" data-act="choose-folder">浏览</button></div></div>`;
}
function pullModeChoices(mode = 'unknown') {
  return [['unknown', '未记录'], ['stable', '稳定拉取'], ['quick', '快速拉取']].map(([value, label]) => `<option value="${value}" ${mode === value ? 'selected' : ''}>${label}</option>`).join('');
}
function previewCheckoutFolder(parent, preset) {
  if (preset.kind === 'resource') {
    const root = String(parent || '').trim().replace(/[\\/]+$/, '');
    const name = String(preset.name || '').replace(/[\\/:*?"<>|]/g, '_').replace(/[. ]+$/, '').trim();
    return [root, preset.region === 'overseas' ? 'Overseas' : 'CN', name].filter(Boolean).join('\\');
  }
  const subpath = String(preset.checkoutSubpath || '').split(/[\\/]+/).filter(Boolean);
  const rawParent = String(parent || '').trim();
  const root = rawParent.replace(/[\\/]+$/, '') || (/^[A-Za-z]:[\\/]?$/.test(rawParent) ? rawParent.slice(0, 2) + '\\' : '');
  const rootParts = root.split(/[\\/]+/).filter(Boolean);
  let matched = 0;
  for (let length = Math.min(subpath.length, rootParts.length); length > 0; length--) {
    if (subpath.slice(0, length).every((part, index) => rootParts.at(-length + index)?.toLowerCase() === part.toLowerCase())) { matched = length; break; }
  }
  return [root, ...subpath.slice(matched)].filter(Boolean).join('\\');
}
function updatePullFolderPreview() {
  const preview = root.querySelector('#pull-folder-preview');
  if (!preview) return;
  const parent = root.querySelector('#field-folder')?.value || '';
  const presets = [...selectedPresets].map((id) => state.presets.find((preset) => preset.id === id)).filter((preset) => preset && (preset.kind === 'resource') === Boolean(modal?.resource));
  const label = modal?.resource ? '资源' : '包体';
  preview.textContent = presets.length ? `拉取位置：${presets.slice(0, 3).map((preset) => previewCheckoutFolder(parent, preset)).join('；')}${presets.length > 3 ? `；另有 ${presets.length - 3} 个${label}` : ''}` : modal?.resource ? '选择资源后，将按 CN / Overseas 分目录' : '选择包体后，将按英文分支目录自动归类';
}
function packageFields(item, kind) {
  const preset = kind === 'preset';
  if (item.kind === 'resource' || kind === 'resource') return resourceFields(item, preset, kind !== 'custom', kind === 'custom');
  const regionField = `<div class="field"><label for="field-region">服务器地区</label><select id="field-region" name="region"><option value="cn" ${item.region !== 'overseas' ? 'selected' : ''}>国服</option><option value="overseas" ${item.region === 'overseas' ? 'selected' : ''}>海外服</option></select></div>`;
  return field('包体名称', 'name', item.name) + regionField + (kind === 'custom' ? '' : field('分类', 'category', item.category, false)) + field('SVN 地址', 'url', item.url, preset || kind === 'custom') + folderField(item.folder, !preset) + (kind === 'custom' ? '<p class="resource-help">拉取完成后自动识别启动 EXE；如有多个候选，可在包体详情中设置。</p>' : field('启动 EXE 相对路径', 'executable', item.executable, preset)) + field('用户名环境变量', 'envUser', item.envUser || 'PACKAGE_USERNAME') + field('密码环境变量', 'envPassword', item.envPassword || 'PACKAGE_PASSWORD') + (kind === 'package' ? '<div class="field"><label for="field-pull-mode">拉取方式（手动标记）</label><select id="field-pull-mode" name="pullMode">' + pullModeChoices(item.pullMode) + '</select></div>' : '');
}
function pullModal() {
  const resource = Boolean(modal.resource);
  const presets = state.presets.filter((item) => (item.kind === 'resource') === resource);
  const hasPresets = presets.length > 0;
  const mode = hasPresets ? pullMode : 'custom';
  const tabs = `<div class="mode-tabs"><button type="button" class="mode-tab ${mode === 'preset' ? 'active' : ''}" data-mode="preset" ${hasPresets ? '' : 'disabled'}>${resource ? '选择资源' : '选择包体'}</button><button type="button" class="mode-tab ${mode === 'custom' ? 'active' : ''}" data-mode="custom">自定义链接</button></div>`;
  const visible = presets.filter((item) => (pullRegion === 'all' || (item.region || 'cn') === pullRegion) && `${item.name} ${item.category || ''}`.toLowerCase().includes(pullSearch.toLowerCase()));
  const regionOptions = [['all', '全部地区'], ['cn', '国服'], ['overseas', '海外']].map(([value, label]) => `<option value="${value}" ${pullRegion === value ? 'selected' : ''}>${label}</option>`).join('');
  const categories = [...new Set(visible.map((item) => item.category || '未分类'))];
  const groupRows = categories.map((categoryName) => `<div class="preset-pick-group"><h3>${esc(categoryName)}</h3><div class="preset-pick-grid">${visible.filter((item) => (item.category || '未分类') === categoryName).map((item) => {
    const existing = state.packages.filter((entry) => entry.url && item.url && entry.url === item.url);
    const quick = existing.filter((entry) => entry.pullMode === 'quick').length;
    const stable = existing.filter((entry) => entry.pullMode === 'stable').length;
    const hint = item.pending || !item.url ? '地址待填写' : quick || stable ? `已有快速 ${quick} · 稳定 ${stable}` : esc((item.region === 'overseas' ? '海外 · ' : '') + (item.name.split(' ').slice(1).join(' ') || 'SVN 包体'));
    return `<label class="preset-pick ${selectedPresets.has(item.id) ? 'checked' : ''} ${item.pending || !item.url ? 'pending' : ''}" title="${esc(item.url || '尚未填写 SVN 地址')}"><input type="checkbox" data-preset-select="${esc(item.id)}" ${selectedPresets.has(item.id) ? 'checked' : ''}><span class="preset-pick-name">${esc(item.name)}</span><small>${hint}</small></label>`;
  }).join('')}</div></div>`).join('');
  const picker = `<div class="preset-picker"><div class="picker-tools"><label class="picker-search">${svgIcon('search')}<input id="pull-search" type="search" placeholder="${resource ? '搜索资源名称' : '搜索包体名称'}" aria-label="搜索包体名称" value="${esc(pullSearch)}"></label><label class="picker-region"><select id="pull-region" aria-label="地区筛选">${regionOptions}</select></label></div><div class="picker-summary"><span>已选 <strong id="selected-count">${selectedPresets.size}</strong></span><div><button type="button" class="link-button" data-act="select-visible">全选当前</button><button type="button" class="link-button" data-act="clear-selection">清空选择</button></div></div><div class="preset-pick-list">${groupRows || '<div class="manage-empty">没有匹配的预设。</div>'}</div></div>`;
  const preview = mode === 'preset' ? '<small id="pull-folder-preview" class="pull-folder-preview"></small>' : '';
  const folder = `<div class="field"><label for="field-folder">父目录<span class="field-hint">${resource ? '（自动归入 CN / Overseas）' : '（自动归入英文目录，如 Dist\\Dev）'}</span></label><div class="input-action"><input id="field-folder" name="folder" value="${esc(modal.folder || '')}" placeholder="${resource ? '例如 D:\\Resources' : '例如 D:\\Cala 或 D:\\Cala\\Dist'}" required><button type="button" class="btn" data-act="choose-folder">浏览</button></div>${preview}</div>`;
  const modes = resource ? '<p class="resource-help">资源使用完整 SVN 拉取，以保留配置表、战斗服文件和外部依赖。</p>' : `<div class="field pull-speed"><span class="pull-speed-label">拉取方式</span><div class="pull-mode-segment"><button type="button" class="pull-mode-option ${pullCheckoutMode !== 'quick' ? 'active' : ''}" data-checkout-mode="stable" aria-pressed="${pullCheckoutMode !== 'quick'}"><span>🛡 稳定</span><small>SVN 工作副本</small></button><button type="button" class="pull-mode-option ${pullCheckoutMode === 'quick' ? 'active' : ''}" data-checkout-mode="quick" aria-pressed="${pullCheckoutMode === 'quick'}"><span>⚡ 快速</span><small>断点续传</small></button></div><input type="hidden" name="checkoutMode" value="${resource ? 'stable' : pullCheckoutMode}"></div>`;
  const body = (mode === 'preset' ? `${picker}${folder}` : packageFields(resource ? { kind: 'resource', ...modal.draft, folder: modal.folder } : { ...modal.draft, folder: modal.folder }, 'custom')) + modes;
  return `<div class="modal-overlay"><form class="modal pull-modal" id="pull-form"><div class="modal-head"><div class="pull-modal-title"><span class="pull-modal-icon">${svgIcon('packages')}</span><h2>${resource ? '拉取资源' : '拉取包体'}</h2><span class="pull-modal-svn">SVN</span></div><button type="button" class="btn icon" data-act="close" title="关闭">×</button></div>${tabs}<div class="modal-body">${body}</div><div class="modal-foot"><button type="button" class="btn" data-act="close">取消</button><button type="submit" class="btn primary">开始拉取</button></div></form></div>`;
}
function scanModal() {
  const result = modal.result;
  const resource = Boolean(modal.resource);
  const subject = resource ? '资源' : '包体';
  const rows = result.found.map((item, index) => `<article class="scan-card ${item.imported ? 'already' : ''}"><label class="scan-card-head"><input type="checkbox" data-scan-index="${index}" ${item.imported ? 'disabled' : 'checked'}><span class="scan-card-title"><strong>${esc(item.name)}</strong><small>${esc(item.category || '未分类')} · ${resource ? esc(resourceTypes[item.resourceType] || '其他资源') : item.pullMode === 'quick' ? '快速拉取' : item.pullMode === 'stable' ? '稳定拉取' : '拉取方式未记录'}</small></span><span class="badge ${item.imported ? '' : 'ok'}">${item.imported ? '已添加' : '可添加'}</span></label><div class="scan-card-detail"><span title="${esc(item.folder)}">${esc(item.folder)}</span><small title="${esc(item.url)}">${esc(item.url)}</small></div>${resource || item.imported ? '' : `<label class="scan-exe">启动 EXE <input aria-label="启动 EXE 相对路径" data-scan-exe="${index}" value="${esc(item.executable)}" placeholder="可稍后配置"></label>`}${resource || item.imported ? '' : '<label class="scan-mode-field">拉取方式<select data-scan-mode="' + index + '">' + pullModeChoices(item.pullMode) + '</select></label>'}</article>`).join('');
  return `<div class="modal-overlay"><div class="modal scan-modal"><div class="modal-head"><h2>扫描${subject}结果</h2><button class="btn icon" data-act="close" title="关闭">×</button></div><div class="scan-summary">扫描磁盘：${esc(result.roots.join('、'))}<br>已遍历 ${result.scanned} 个目录；找到 ${result.found.length} 个${subject}；无法识别 SVN 地址 ${result.unmatched || 0} 个；无法读取 ${result.unreadable || 0} 个目录。${result.canceled ? '<br>扫描已停止，结果不完整。' : ''}${result.unreadable ? `<br>部分目录无法读取，结果可能不完整。<details><summary>查看无法读取的目录示例</summary>${(result.unreadablePaths || []).map((folder) => `<div class="scan-path" title="${esc(folder)}">${esc(folder)}</div>`).join('')}</details>` : ''}</div><div class="scan-list">${rows || `<div class="scan-message">未找到可导入的本地${subject}。请确认目录是已配置预设地址的 SVN 工作副本。</div>`}</div><div class="modal-foot"><button class="btn" data-act="close">关闭</button><button class="btn primary" data-act="import-scan" ${!result.found.some((item) => !item.imported) ? 'disabled' : ''}>添加选中${subject}</button></div></div></div>`;
}
function multiModal() {
  const { count, startNumber, accounts } = modal.plan;
  const columns = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  const choices = state.accounts.map((account) => {
    const index = accounts.indexOf(account.id);
    return `<label class="multi-account-choice ${index >= 0 ? 'selected' : ''}"><input type="checkbox" data-multi-choice="${esc(account.id)}" ${index >= 0 ? 'checked' : ''} ${modal.busy || !account.hasPassword || (accounts.length >= 8 && index < 0) ? 'disabled' : ''}><span><strong>${esc(account.username)}</strong></span>${index >= 0 ? `<b>${startNumber + index}</b>` : ''}</label>`;
  }).join('');
  const previews = Array.from({ length: count }, (_, index) => `<div class="preview-window ${index < accounts.length ? 'assigned' : ''}">${startNumber + index}</div>`).join('');
  const assignments = accounts.length ? accounts.map((id, index) => `${startNumber + index} → ${state.accounts.find((entry) => entry.id === id)?.username || '账号已移除'}`).join('　') : '账号池为空，不填写账号';
  return `<div class="modal-overlay"><form class="modal multi-modal" id="multi-form"><div class="modal-head"><div><h2>▢&nbsp; 多开</h2><p>${esc(modal.item.name)}</p></div><button type="button" class="btn icon" data-act="close" title="关闭">×</button></div><div class="modal-body"><div class="multi-count-control" style="--range-fill:calc(${(count - 1) / 7 * 100}% + ${14 - (count - 1) / 7 * 28}px)"><div class="multi-count-heading"><output id="multi-count-value" for="multi-count">${count} 个</output><span>默认 1280×720</span><button type="button" class="multi-count-reset" data-act="multi-reset" title="恢复默认设置" aria-label="恢复默认设置"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5a6.5 6.5 0 1 1-1 5M4 2v3.5H.5"/></svg></button></div><div class="multi-range-wrap ${accounts.length || modal.busy ? 'disabled' : ''}"><input class="multi-range" id="multi-count" type="range" min="1" max="8" step="1" value="${count}" aria-label="窗口数量" aria-valuetext="${count} 个窗口" ${accounts.length || modal.busy ? 'disabled' : ''}><div class="multi-range-ticks" aria-hidden="true">${Array.from({ length: 8 }, (_, index) => `<i class="${index + 1 === count ? 'current' : index + 1 < count ? 'filled' : ''}"></i>`).join('')}</div></div></div><div class="multi-fields"><label>起始编号<input id="multi-start" type="number" min="1" max="9999" required value="${esc(startNumber)}"></label><label>分辨率<input id="multi-width" type="number" min="640" max="7680" value="${esc(modal.plan.width)}" aria-label="窗口宽度"></label><span class="dimension-cross">×</span><label class="height-field"><span>&nbsp;</span><input id="multi-height" type="number" min="360" max="4320" value="${esc(modal.plan.height)}" aria-label="窗口高度"></label></div><div class="layout-preview"><div class="preview-stage"><div class="preview-monitor" style="--preview-columns:${columns};--preview-rows:${rows}">${previews}</div></div><span id="multi-layout-label">${columns} 列 × ${rows} 行</span></div><p class="multi-note">默认使用游戏支持的 1280×720；窗口较多时可能重叠。自定义分辨率请使用游戏支持的显示模式。账号池中的账号会按顺序自动对应窗口，一个账号对应一个程序。</p><label class="multi-save-row"><span>独立运行数据<small>有账号时自动按账号隔离存档；账号池为空时可手动开启</small></span><span class="switch"><input id="multi-saves" type="checkbox" ${(accounts.length || modal.plan.separateSaves) ? 'checked' : ''} ${accounts.length ? 'disabled' : ''}><i></i></span></label><div class="multi-section-label">账号池 <span>已选 ${accounts.length}　<button type="button" class="link-button" data-act="multi-clear">重新分配</button>　<button type="button" class="link-button" data-act="multi-accounts">管理账号</button></span></div>${choices ? `<div class="multi-account-grid">${choices}</div>` : '<div class="multi-empty">还没有保存账号，请先添加账号。</div>'}<details class="multi-assignment"><summary>自定义 · 窗口账号对应</summary><p>${esc(assignments)}${accounts.length < count ? `　其余 ${count - accounts.length} 个窗口不填写账号` : ''}</p></details></div><div class="modal-foot"><span class="multi-saved">${modal.busy ? '启动请求已提交，正在等待游戏窗口…' : '按当前设置启动'}</span><button type="submit" class="btn primary" id="multi-submit" ${modal.busy ? 'disabled' : ''}>${modal.busy ? '正在启动…' : `▶&nbsp; 启动 ${count} 个`}</button></div></form></div>`;
}

function editor() {
  if (!modal) return '';
  if (modal.kind === 'ota-restart') return `<div class="modal-overlay"><div class="modal ota-restart-modal" role="dialog" aria-modal="true" aria-labelledby="ota-restart-title"><div class="modal-head"><div class="ota-restart-icon">↻</div><button type="button" class="btn icon" data-act="close" aria-label="关闭">×</button></div><div class="modal-body"><h2 id="ota-restart-title">更新已准备好</h2><p>PackageHub ${esc(otaResult?.version || '')} 已下载并校验。现在重启程序即可完成安装。</p><small>程序会自动关闭并重新打开。</small></div><div class="modal-foot"><button type="button" class="btn" data-act="close">稍后重启</button><button type="button" class="btn primary" data-act="ota-confirm-install">立即重启并更新</button></div></div></div>`;
  if (modal.kind === 'instances') return instanceModal();
  if (modal.kind === 'pull') return pullModal();
  if (modal.kind === 'scan') return scanModal();
  if (modal.kind === 'multi') return multiModal();
  if (modal.kind === 'rollback') {
    const item = modal.item;
    return `<div class="modal-overlay"><form class="modal" id="rollback-form"><div class="modal-head"><h2>回退 SVN 版本</h2><button type="button" class="btn icon" data-act="close" title="关闭">×</button></div><div class="modal-body"><p>${esc(item.name)} · 当前工作副本 r${esc(item.metadata?.revision || '未知')}</p><label class="field"><span>目标修订号</span><input name="revision" type="number" min="1" max="2147483647" step="1" required placeholder="例如 12345" autofocus></label><p>将此包体的 SVN 工作副本切换到指定修订号。未提交的本地修改可能产生冲突；普通更新可恢复到最新修订号。</p></div><div class="modal-foot"><button type="button" class="btn" data-act="close">取消</button><button type="submit" class="btn primary">开始回退</button></div></form></div>`;
  }
  if (modal.kind === 'launcher') return launcherEditor();
  if (modal.kind === 'private') return privateEditor();
  const item = modal.item || {}, account = modal.kind === 'account';
  const title = `${item.id ? '编辑' : '添加'}${account ? '账号' : modal.kind === 'preset' ? item.kind === 'resource' ? '资源地址' : '预设' : item.kind === 'resource' ? '本地资源' : '包体'}`;
  const draft = modal.draft || item;
  const passwordField = `<div class="field"><label for="field-password">密码</label><div class="password-control"><input id="field-password" name="password" type="${modal.passwordVisible ? 'text' : 'password'}" value="${esc(draft.password || '')}" autocomplete="off" ${modal.passwordLoading ? 'disabled' : ''}><button type="button" class="btn password-toggle" data-act="toggle-password" aria-label="${modal.passwordVisible ? '隐藏密码' : '显示密码'}" ${modal.passwordLoading ? 'disabled' : ''}>${modal.passwordVisible ? '隐藏' : '显示'}</button></div>${modal.passwordLoading ? '<small>正在读取已保存的密码…</small>' : ''}</div>`;
  const body = account ? field('用户名', 'username', draft.username) + passwordField : packageFields(item, modal.kind);
  return `<div class="modal-overlay"><form class="modal" id="editor"><div class="modal-head"><h2>${title}</h2><button type="button" class="btn icon" data-act="close" title="关闭">×</button></div><div class="modal-body">${body}</div><div class="modal-foot">${item.id && !account ? `<button type="button" class="btn danger" data-act="remove-${modal.kind}" data-id="${esc(item.id)}">移除${modal.kind === 'preset' ? '预设' : item.kind === 'resource' ? '资源' : '包体'}</button>` : ''}<button type="button" class="btn" data-act="close">取消</button><button type="submit" class="btn primary">保存</button></div></form></div>`;
}
function applyFluentControls() {
  root.querySelectorAll('button.btn:not(.icon):not(.commit-toggle):not(#launcher-form button):not(#general-settings button)').forEach((button) => {
    const control = document.createElement('fluent-button');
    for (const attribute of button.attributes) {
      if (attribute.name !== 'class') control.setAttribute(attribute.name, attribute.value);
    }
    control.className = button.classList.contains('danger') ? 'fluent-action danger' : 'fluent-action';
    control.setAttribute('appearance', button.classList.contains('primary') ? 'primary' : 'outline');
    if (button.closest('form') && !button.hasAttribute('type')) control.setAttribute('type', 'submit');
    control.innerHTML = button.innerHTML;
    button.replaceWith(control);
  });
  root.querySelectorAll('.switch input').forEach((input) => {
    const control = document.createElement('fluent-switch');
    for (const attribute of input.attributes) {
      if (!['type', 'checked', 'disabled'].includes(attribute.name)) control.setAttribute(attribute.name, attribute.value);
    }
    control.checked = input.checked;
    control.disabled = input.disabled;
    if (!control.hasAttribute('aria-label')) control.setAttribute('aria-label', input.id === 'multi-saves' ? '独立存档目录' : '自动更新');
    input.parentElement.replaceWith(control);
  });
}
function render(force = false) {
  if (!force && updateTransferCards()) return;
  if (!force && root.contains(document.activeElement) && document.activeElement?.matches('select')) { pendingFilterRender = true; return; }
  pendingFilterRender = false;
  if (renderedPage === 'search' && page !== 'search') configView.term = '';
  renderedPage = page;
  applyAppearance();
  const activeInput = document.activeElement;
  let textFocus = null;
  if (root.contains(activeInput) && (activeInput instanceof HTMLTextAreaElement || activeInput instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'file', 'color', 'date', 'datetime-local', 'month', 'time', 'week'].includes(activeInput.type))) {
    let start = null, end = null, direction = 'none';
    try { start = activeInput.selectionStart; end = activeInput.selectionEnd; direction = activeInput.selectionDirection || 'none'; } catch { /* Number inputs do not expose a text selection range. */ }
    textFocus = { id: activeInput.id, name: activeInput.name, formId: activeInput.form?.id || '', value: activeInput.value, start, end, direction };
  }
  if (!cats().includes(category)) category = '全部';
  const mainScroll = root.querySelector('.main')?.scrollTop || 0;
  const sideScroll = root.querySelector('.sidebar')?.scrollTop || 0;
  const menuItem = contextMenu && state.packages.find((item) => item.id === contextMenu.id);
  const menu = menuItem ? `<div class="package-context" role="menu" style="left:${Math.max(8, Math.min(contextMenu.x, window.innerWidth - 190))}px;top:${Math.max(8, Math.min(contextMenu.y, window.innerHeight - 360))}px"><button data-act="pin-package" data-id="${esc(menuItem.id)}">${menuItem.pinned ? '取消置顶' : '置顶'}</button><hr>${menuItem.kind === 'resource' ? menuItem.sourceType === 'local' ? '' : `<button data-act="${menuItem.checkedOut ? 'update' : 'checkout'}" data-id="${esc(menuItem.id)}">${menuItem.checkedOut ? '更新资源' : '重新拉取'}</button>` : `<button data-act="launch" data-id="${esc(menuItem.id)}" ${!menuItem.executable ? 'disabled' : ''}>启动</button><button data-act="multi-launch" data-id="${esc(menuItem.id)}" ${!menuItem.executable ? 'disabled' : ''}>多开</button>${menuItem.updateCheck?.state === 'available' ? `<button data-act="update" data-id="${esc(menuItem.id)}">更新</button>` : ''}<button data-act="repair" data-id="${esc(menuItem.id)}">修复包体</button>${menuItem.sourceType === 'svn' ? `<button data-act="rollback" data-id="${esc(menuItem.id)}">回退 SVN 版本</button>` : ''}`}${menuItem.sourceType === 'local' ? '' : `<button data-act="cleanup" data-id="${esc(menuItem.id)}">清理 SVN</button>`}<hr><button data-act="open" data-id="${esc(menuItem.id)}">打开目录</button><button data-act="edit-package" data-id="${esc(menuItem.id)}">详情</button><hr><button class="danger" data-act="remove-package" data-id="${esc(menuItem.id)}">移除</button></div>` : '';
  if (!labels[page]) page = 'packages';
  const resourceScope = page === 'resources' || page === 'settings' && settingsTab === 'resources';
  const allAutoItems = (resourceScope ? resourceItems() : local()).filter((item) => item.checkedOut && item.sourceType !== 'local');
  const allAutoChecked = allAutoItems.length && allAutoItems.every((item) => item.autoUpdate) ? 'checked' : '';
  root.innerHTML = `<div class="shell"><aside class="sidebar"><div class="brand"><span class="brand-mark"><img src="brand.svg" alt=""></span><span>PackageHub</span></div><div class="side-label">工作空间</div>${nav('packages', local().length)}${nav('resources', resourceItems().length)}${nav('search')}${nav('launcher', state.launchers?.length || '')}${nav('private')}${nav('tools')}<div class="nav-bottom"><span class="svn-status"><i class="dot ${state.svn ? '' : 'bad'}"></i> SVN ${state.svn ? '已就绪' : '未检测到'}</span>${nav('transfers', state.jobs.length || '')}${nav('settings')}</div></aside><div class="content"><header class="topbar app-titlebar"><span class="breadcrumb">${labels[page]}</span><div class="titlebar-actions">${page === 'tools' ? '' : `<label class="all-auto" title="开启后先检查${resourceScope ? '资源' : '包体'}，有新内容才自动更新"><span>自动更新</span><span class="switch"><input type="checkbox" id="all-auto-update" aria-label="全部自动更新" ${allAutoChecked} ${!allAutoItems.length ? 'disabled' : ''}><i></i></span></label><span class="app-header-version" title="当前应用版本">v${esc(state.appVersion || '—')}</span><button class="btn icon titlebar-icon" data-act="refresh-updates" title="检查${resourceScope ? '资源' : '包体'}更新" aria-label="检查${resourceScope ? '资源' : '包体'}更新">${svgIcon('refresh')}</button>`}<span class="app-update-anchor">${programUpdateTrigger()}${programUpdateCard()}</span><button class="btn icon titlebar-icon" data-act="toggle-theme" title="切换主题" aria-label="切换主题">${svgIcon((settingsDraft.theme ?? state.settings?.theme) === 'dark' || document.body.dataset.theme === 'dark' && (settingsDraft.theme ?? state.settings?.theme) !== 'light' ? 'sun' : 'moon')}</button></div><div class="window-controls"><button data-window="minimize" aria-label="最小化">–</button><button data-window="maximize" aria-label="最大化">□</button><button data-window="close" aria-label="关闭">×</button></div></header><main class="main page-${page}${['packages', 'resources'].includes(page) ? ' inventory-page' : ''}">${({ packages, resources: resourcePage, search: configSearchPage, launcher: launcherPage, private: privatePage, tools: toolsPage, settings, transfers })[page]()}</main></div></div>${editor()}${menu}`;
  transferRenderKey = page === 'transfers' ? currentTransferShape() : '';
  state.packages.filter((item) => item.kind !== 'resource').forEach((item, index) => {
    const heading = root.querySelector(`.page-packages [data-package-id="${CSS.escape(item.id)}"] .package-heading`);
    if (heading) heading.insertAdjacentHTML('beforeend', `<span class="update-priority" title="更新优先级；拖动卡片右侧把手可调整">优先级 ${index + 1}</span>`);
  });
  for (const item of state.packages.filter((entry) => entry.sourceType === 'sync')) {
    const row = root.querySelector(`[data-package-id="${CSS.escape(item.id)}"]`);
    const auto = row?.querySelector('[data-auto-id]');
    if (auto) auto.closest('label').title = '自动检查并同步快速包';
    if (contextMenu?.id === item.id) root.querySelectorAll('.package-context [data-act="repair"],.package-context [data-act="cleanup"]').forEach((button) => { button.disabled = true; button.title = '轻量包不使用 SVN 工作副本缓存'; });
  }
  if (menuItem && (job(menuItem.id) || pendingCleanups.has(menuItem.id))) root.querySelectorAll('.package-context [data-act="cleanup"],.package-context [data-act="repair"],.package-context [data-act="rollback"],.package-context [data-act="update"]').forEach((button) => { button.disabled = true; });
  applyFluentControls();
  root.querySelector('.main').scrollTop = mainScroll;
  root.querySelector('.sidebar').scrollTop = sideScroll;
  const allAuto = root.querySelector('#all-auto-update');
  if (allAuto) { const items = allAutoItems; const mixed = items.some((item) => item.autoUpdate) && items.some((item) => !item.autoUpdate); allAuto.toggleAttribute('data-mixed', mixed); allAuto.setAttribute('aria-checked', mixed ? 'mixed' : String(allAuto.checked)); }
  const resourceAuto = root.querySelector('#resource-auto-update');
  if (resourceAuto) { const items = resourceItems().filter((item) => item.checkedOut && item.sourceType !== 'local'); const mixed = items.some((item) => item.autoUpdate) && items.some((item) => !item.autoUpdate); resourceAuto.toggleAttribute('data-mixed', mixed); resourceAuto.setAttribute('aria-checked', mixed ? 'mixed' : String(resourceAuto.checked)); }
  updatePullFolderPreview();
  if (textFocus) {
    const input = textFocus.id ? document.getElementById(textFocus.id) : [...root.querySelectorAll('input,textarea')].find((control) => control.name === textFocus.name && (control.form?.id || '') === textFocus.formId);
    if (input && root.contains(input) && (input.form?.id || '') === textFocus.formId) {
      input.value = textFocus.value;
      input.focus({ preventScroll: true });
      if (textFocus.start !== null && typeof input.setSelectionRange === 'function') {
        try { input.setSelectionRange(textFocus.start, textFocus.end, textFocus.direction); } catch { /* Keep focus when a control cannot restore a selection. */ }
      }
    }
  }
}

// Keep the drag area from triggering an accidental maximize on double click.
root.addEventListener('dblclick', (event) => {
  if (event.target.closest('.app-titlebar')) event.preventDefault();
}, true);
root.addEventListener('contextmenu', (event) => {
  const row = event.target.closest('.package-row');
  if (!row || modal) return;
  event.preventDefault();
  contextMenu = { id: row.dataset.packageId, x: event.clientX, y: event.clientY };
  render();
});
root.addEventListener('compositionstart', (event) => {
  if (event.target.id !== 'config-term') return;
  configComposing = true;
  clearTimeout(configSearchTimer);
});
root.addEventListener('compositionend', (event) => {
  if (event.target.id !== 'config-term') return;
  configComposing = false;
  configView.term = event.target.value;
  configView.page = 1;
  clearTimeout(configSearchTimer);
  configSearchTimer = setTimeout(() => void queryConfigSearch(), 180);
});
root.addEventListener('dragstart', (event) => {
  const queueHandle = event.target.closest('[data-queue-drag]');
  if (queueHandle) {
    draggingQueue = queueHandle.dataset.queueDrag;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', draggingQueue);
    queueHandle.closest('.queued-task').classList.add('dragging');
    return;
  }
  const handle = event.target.closest('[data-drag-id]');
  if (!handle) { event.preventDefault(); return; }
  draggingPackage = handle.dataset.dragId;
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', draggingPackage);
  handle.closest('.package-row').classList.add('dragging');
});
root.addEventListener('dragover', (event) => {
  if (draggingQueue) {
    const row = event.target.closest('.queued-task');
    if (!row || row.dataset.queueId === draggingQueue) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    root.querySelectorAll('.queued-task.drop-target').forEach((entry) => entry.classList.remove('drop-target'));
    row.classList.add('drop-target');
    return;
  }
  const row = event.target.closest('.package-row');
  if (!draggingPackage || !row || row.dataset.packageId === draggingPackage) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  root.querySelectorAll('.package-row.drop-target').forEach((entry) => entry.classList.remove('drop-target'));
  row.classList.add('drop-target');
});
root.addEventListener('dragleave', (event) => {
  const queued = event.target.closest('.queued-task');
  if (queued && !queued.contains(event.relatedTarget)) queued.classList.remove('drop-target');
  const row = event.target.closest('.package-row');
  if (row && !row.contains(event.relatedTarget)) row.classList.remove('drop-target');
});
root.addEventListener('drop', async (event) => {
  if (draggingQueue) {
    const row = event.target.closest('.queued-task');
    if (!row || row.dataset.queueId === draggingQueue) return;
    event.preventDefault();
    const sourceId = draggingQueue;
    draggingQueue = '';
    root.querySelectorAll('.queued-task.dragging,.queued-task.drop-target').forEach((entry) => entry.classList.remove('dragging', 'drop-target'));
    const after = event.clientY > row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2;
    const result = await call('reorderQueue', sourceId, row.dataset.queueId, after);
    if (result?.order?.length) {
      const sourceIndex = state.packages.findIndex((item) => item.id === sourceId);
      if (sourceIndex >= 0) {
        const [source] = state.packages.splice(sourceIndex, 1);
        state.packages.splice(state.packages.findIndex((item) => item.id === row.dataset.queueId) + Number(after), 0, source);
      }
      state.queueOrder = result.order;
      result.order.forEach((id, index) => { const job = state.jobs.find((item) => item.id === id && item.state === 'queued'); if (job) job.priority = -1000 + index; });
      render();
    }
    return;
  }
  const row = event.target.closest('.package-row');
  if (!row || !draggingPackage) return;
  event.preventDefault();
  const sourceId = draggingPackage;
  draggingPackage = '';
  root.querySelectorAll('.package-row.dragging,.package-row.drop-target').forEach((entry) => entry.classList.remove('dragging', 'drop-target'));
  if (row.dataset.packageId !== sourceId) {
    const after = event.clientY > row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2;
    const result = await call('reorderPackage', sourceId, row.dataset.packageId, after);
    if (result) {
      const sourceIndex = state.packages.findIndex((item) => item.id === sourceId);
      if (sourceIndex >= 0) {
        const [source] = state.packages.splice(sourceIndex, 1);
        state.packages.splice(state.packages.findIndex((item) => item.id === row.dataset.packageId) + Number(after), 0, source);
      }
      sortMode = 'priority'; render();
    }
  }
});
root.addEventListener('dragend', () => {
  if (draggingQueue) { draggingQueue = ''; render(); }
  draggingPackage = '';
  root.querySelectorAll('.package-row.dragging,.package-row.drop-target').forEach((entry) => entry.classList.remove('dragging', 'drop-target'));
});

root.addEventListener('change', async (event) => {
  const element = event.target;
  if (element.id === 'config-resource') { configView.resourceId = element.value; configView.tableId = ''; configView.term = ''; configView.page = 1; configView.result = null; render(true); void loadConfigSearch(); return; }
  if (element.closest('#general-settings,#ota-form')) { editSetting(element, true); return; }
  if (element.closest('#launcher-form')) {
    if (element.id === 'launcher-package' && element.value === '__browse_official__') {
      const previousPackageId = launcherDraft.packageId || '';
      const selected = await call('chooseOfficialGameFile');
      if (!selected) { element.value = previousPackageId; return; }
      const expected = launcherDraft.region === 'overseas' ? 'strinova.exe' : 'calabiyau.exe';
      if (selected.split(/[\\/]/).at(-1).toLowerCase() !== expected) { element.value = previousPackageId; notice('所选游戏 EXE 与启动器地区不匹配', true); return; }
      launcherDraft = { ...launcherDraft, ...Object.fromEntries(new FormData(element.form)), officialGamePath: selected.replace(/[\\/][^\\/]+$/, ''), packageId: '', pathOnly: false, serverId: 'disabled' };
      render(true);
      return;
    }
    launcherDraft = { ...launcherDraft, ...Object.fromEntries(new FormData(element.form)) };
    if (element.id === 'launcher-region') {
      launcherDraft.packageId = '';
      launcherDraft.currentGamePath = '';
      launcherDraft.currentGameInstalled = false;
      const preset = state.serverPresets.find((item) => item.region === element.value);
      launcherDraft.serverId = preset?.id || 'custom';
      launcherDraft.dirServer = preset?.address || '';
      launcherDraft.dirVersion = preset?.version || '0.0.0.0';
    }
    if (element.id === 'launcher-package') {
      launcherDraft.pathOnly = element.value === '__current__';
      if (launcherDraft.pathOnly) {
        launcherDraft.serverId = 'current';
      } else if (!element.value && launcherDraft.officialGamePath) {
        launcherDraft.serverId = 'disabled';
      } else if (element.value) {
        // The official launcher's version does not describe a selected SVN game build.
        launcherDraft.launcherVersion = '9.9.9.99';
      }
      if (!launcherDraft.pathOnly && launcherDraft.serverId === 'current') {
        const preset = state.serverPresets.find((item) => item.region === launcherDraft.region);
        launcherDraft.serverId = preset?.id || 'custom';
        launcherDraft.dirServer = preset?.address || '';
        launcherDraft.dirVersion = preset?.version || '0.0.0.0';
      }
    }
    if (element.id === 'launcher-server-id' && !['custom', 'current', 'disabled'].includes(element.value)) {
      const preset = state.serverPresets.find((item) => item.id === element.value);
      launcherDraft.dirServer = preset.address;
      launcherDraft.dirVersion = preset.version;
    }
    render(true);
    return;
  }
  if (element.dataset.scanDrive) { const drives = settingsTab === 'resources' ? resourceManagement.drives : selectedScanDrives; if (element.checked) drives.add(element.dataset.scanDrive); else drives.delete(element.dataset.scanDrive); render(); return; }
  if (element.id === 'pull-filter') { pullFilter = element.value; render(true); return; }
  if (element.id === 'resource-sort-mode') { resourceView.sort = element.value; render(true); return; }
  if (element.id === 'sort-mode') { sortMode = element.value; render(true); return; }
  if (element.id === 'all-auto-update') { const result = await call('setAllAutoUpdate', element.checked, page === 'resources' || page === 'settings' && settingsTab === 'resources' ? 'resource' : undefined); if (!result) render(); return; }
  if (element.id === 'resource-auto-update') { const result = await call('setAllAutoUpdate', element.checked, 'resource'); if (!result) render(); return; }
  if (element.dataset.autoId) { const result = await call('setAutoUpdate', element.dataset.autoId, element.checked); if (!result) render(); }
  if (element.id === 'pull-region' && modal?.kind === 'pull') { pullRegion = element.value; render(true); return; }
  if (element.dataset.presetSelect !== undefined && modal?.kind === 'pull') { if (element.checked) selectedPresets.add(element.dataset.presetSelect); else selectedPresets.delete(element.dataset.presetSelect); const count = root.querySelector('#selected-count'); if (count) count.textContent = selectedPresets.size; root.querySelectorAll(`[data-preset-select="${element.dataset.presetSelect}"]`).forEach((box) => box.closest('.preset-pick')?.classList.toggle('checked', element.checked)); updatePullFolderPreview(); return; }
  if (element.dataset.queueSelect !== undefined) {
    if (element.checked) selectedQueue.add(element.dataset.queueSelect); else selectedQueue.delete(element.dataset.queueSelect);
    element.closest('.queued-task')?.classList.toggle('selected', element.checked);
    const entries = queuedEntries();
    const count = [...selectedQueue].filter((id) => entries.some((entry) => entry.id === id)).length;
    const label = root.querySelector('#queue-selected-count');
    if (label) label.textContent = `已选 ${count} 项`;
    const bulk = root.querySelector('[data-act="queue-prioritize-selected"]');
    if (bulk) bulk.disabled = !count;
    const all = root.querySelector('[data-act="queue-select-all"]');
    if (all) all.textContent = count && count === entries.length ? '清空选择' : '全选';
    return;
  }
  if (modal?.kind === 'multi') {
    if (element.dataset.multiChoice !== undefined) {
      const id = element.dataset.multiChoice;
      if (element.checked && !modal.plan.accounts.includes(id) && modal.plan.accounts.length < 8) modal.plan.accounts.push(id);
      if (!element.checked) modal.plan.accounts = modal.plan.accounts.filter((entry) => entry !== id);
      const accountOrder = new Map(state.accounts.map((account, index) => [account.id, index]));
      modal.plan.accounts.sort((left, right) => (accountOrder.get(left) ?? Infinity) - (accountOrder.get(right) ?? Infinity));
      modal.plan.count = Math.max(1, modal.plan.accounts.length);
      render();
    }
    if (element.id === 'multi-saves') { modal.plan.separateSaves = element.checked; render(); }
  }
});
root.addEventListener('input', (event) => {
  if (event.target.id === 'coordinate-input') { coordinateText = event.target.value; updateCoordinateResults(); return; }
  if (event.target.matches('.coordinate-row-input')) { editCoordinateRow(event.target); return; }
  if (modal?.kind === 'pull' && event.target.closest('#pull-form') && event.target.name) {
    if (event.target.name === 'folder') modal.folder = event.target.value;
    if (pullMode === 'custom') modal.draft[event.target.name] = event.target.value;
    if (event.target.name === 'folder') updatePullFolderPreview();
    return;
  }
  if (event.target.id === 'config-term') { configView.term = event.target.value; configView.page = 1; if (configComposing) return; clearTimeout(configSearchTimer); configSearchTimer = setTimeout(() => void queryConfigSearch(), 180); return; }
  if (event.target.id === 'pull-search' && modal?.kind === 'pull') { pullSearch = event.target.value; const list = root.querySelector('.preset-pick-list'); if (list) { const presets = state.presets.filter((item) => (item.kind === 'resource') === Boolean(modal.resource)); const visible = presets.filter((item) => (pullRegion === 'all' || (item.region || 'cn') === pullRegion) && `${item.name} ${item.category || ''}`.toLowerCase().includes(pullSearch.toLowerCase())); const categories = [...new Set(visible.map((item) => item.category || '未分类'))]; list.innerHTML = categories.map((name) => `<div class="preset-pick-group"><h3>${esc(name)}</h3><div class="preset-pick-grid">${visible.filter((item) => (item.category || '未分类') === name).map((item) => `<label class="preset-pick ${selectedPresets.has(item.id) ? 'checked' : ''}" title="${esc(item.url || '尚未填写 SVN 地址')}"><input type="checkbox" data-preset-select="${esc(item.id)}" ${selectedPresets.has(item.id) ? 'checked' : ''}><span class="preset-pick-name">${esc(item.name)}</span><small>${esc(item.name.split(' ').slice(1).join(' ') || 'SVN 包体')}</small></label>`).join('')}</div></div>`).join('') || '<div class="manage-empty">没有匹配的预设。</div>'; } return; }
  if (event.target.closest('#general-settings,#ota-form')) { if (event.target.matches('input:not([type=checkbox])')) editSetting(event.target); return; }
  if (event.target.closest('#launcher-form')) {
    launcherDraft = { ...launcherDraft, ...Object.fromEntries(new FormData(event.target.form)) };
    if (event.target.id === 'launcher-server') {
      launcherDraft.serverId = 'custom';
      document.getElementById('launcher-server-id').value = 'custom';
    }
    return;
  }
  if (modal?.kind === 'account' && ['name', 'username', 'password'].includes(event.target.name)) { modal.draft[event.target.name] = event.target.value; return; }
  if (modal?.kind === 'multi') {
    if (event.target.id === 'multi-count') {
      const count = Number(event.target.value);
      modal.plan.count = count;
      // Keep the active input mounted so pointer dragging and keyboard focus survive.
      event.target.setAttribute('aria-valuetext', `${count} 个窗口`);
      root.querySelector('#multi-count-value').textContent = `${count} 个`;
      root.querySelector('.multi-count-control').style.setProperty('--range-fill', `calc(${(count - 1) / 7 * 100}% + ${14 - (count - 1) / 7 * 28}px)`);
      root.querySelectorAll('.multi-range-ticks i').forEach((tick, index) => {
        tick.classList.toggle('current', index + 1 === count);
        tick.classList.toggle('filled', index + 1 < count);
      });
      const columns = Math.ceil(Math.sqrt(count));
      const preview = root.querySelector('.preview-monitor');
      preview.style.setProperty('--preview-columns', columns);
      preview.style.setProperty('--preview-rows', Math.ceil(count / columns));
      preview.innerHTML = Array.from({ length: count }, (_, index) => `<div class="preview-window">${modal.plan.startNumber + index}</div>`).join('');
      root.querySelector('#multi-layout-label').textContent = `${columns} 列 × ${Math.ceil(count / columns)} 行`;
      root.querySelector('.multi-assignment p').textContent = `账号池为空，不填写账号　其余 ${count} 个窗口不填写账号`;
      root.querySelector('#multi-submit').innerHTML = `▶&nbsp; 启动 ${count} 个`;
      return;
    }
    if (event.target.id === 'multi-start') { modal.plan.startNumber = event.target.value === '' ? '' : Number(event.target.value); return; }
    if (['multi-width', 'multi-height'].includes(event.target.id)) { modal.plan[event.target.id === 'multi-width' ? 'width' : 'height'] = event.target.value; modal.plan.custom = Boolean(modal.plan.width && modal.plan.height); return; }
  }
  if (!['search', 'settings-search', 'resource-search', 'resource-settings-search'].includes(event.target.id)) return;
  if (event.target.id === 'resource-settings-search') resourceManagement.search = event.target.value;
  else if (event.target.id === 'resource-search') resourceView.search = event.target.value;
  else if (event.target.id === 'search') search = event.target.value; else settingsSearch = event.target.value;
  const position = event.target.selectionStart;
  const inputId = event.target.id;
  render();
  const input = document.getElementById(inputId);
  input.focus(); if (position !== null) input.setSelectionRange(position, position);
});
root.addEventListener('focusout', (event) => {
  if (event.target.isConnected && event.target.closest('#general-settings,#ota-form') && event.target.name in settingsDraft) queueSettingSave(event.target.name);
  if (event.target.matches('select')) setTimeout(() => { if (pendingFilterRender && !document.activeElement?.matches('select')) render(); }, 0);
});
root.addEventListener('click', async (event) => {
  const control = event.target.closest('[data-window]');
  if (!control) return;
  if (control.dataset.window === 'close') { for (const name of Object.keys(settingsDraft)) queueSettingSave(name); await settingsSaveQueue; }
  window.packageApp.windowControls[control.dataset.window]();
});
root.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-act],[data-page],[data-cat],[data-package-filter],[data-mode],[data-settings-tab],[data-download-tab],[data-resource-type],[data-resource-filter],[data-checkout-mode],[data-config-table],[data-config-page],[data-config-copy]');
  if (!button || button.disabled) { if (contextMenu) { contextMenu = null; root.querySelector('.package-context')?.remove(); } return; }
  if (contextMenu) { contextMenu = null; root.querySelector('.package-context')?.remove(); }
  const { act, id } = button.dataset;
  if (button.dataset.resourceType) { resourceView.type = button.dataset.resourceType; render(); return; }
  if (button.dataset.resourceFilter) { resourceView.filter = button.dataset.resourceFilter; render(); if (resourceView.filter === 'updates') await call('checkPackageUpdates', 'resource'); return; }
  if (act === 'resource-refresh') { await call('checkPackageUpdates', 'resource'); return; }
  if (act === 'search-resource') { configView.resourceId = id; configView.tableId = ''; configView.term = ''; configView.page = 1; page = 'search'; void loadConfigSearch(); return; }
  if (act === 'resource-clear') { Object.assign(resourceView, { type: 'all', filter: 'all', search: '' }); render(); return; }
  if (act === 'resource-preset') { modal = { kind: 'preset', item: { kind: 'resource', resourceType: 'server' } }; render(); return; }
  if (act === 'resource-pull') { const presets = state.presets.filter((item) => item.kind === 'resource'); pullMode = presets.length && !id ? 'preset' : id ? 'preset' : 'custom'; selectedPresets.clear(); if (id) selectedPresets.add(id); pullRegion = 'all'; pullSearch = ''; pullCheckoutMode = 'stable'; modal = { kind: 'pull', resource: true, presetId: id || presets[0]?.id, folder: '', draft: {} }; render(); return; }
  if (act === 'view-downloads') { page = 'transfers'; downloadTab = 'current'; render(); return; }
  if (act === 'launcher-add' || act === 'launcher-edit') {
    launcherDraft = act === 'launcher-edit' ? { ...(state.launchers || []).find((entry) => entry.id === id) } : { region: 'cn', serverId: state.serverPresets.find((entry) => entry.region === 'cn')?.id || 'custom', dirServer: state.serverPresets.find((entry) => entry.region === 'cn')?.address || '', dirVersion: state.serverPresets.find((entry) => entry.region === 'cn')?.version || '0.0.0.0' };
    modal = { kind: 'launcher' }; render(); return;
  }
  if (act === 'launcher-remove') {
    if (!confirm('确定移除这套启动器配置？不会删除本地文件。')) return;
    const result = await call('removeLauncher', id);
    if (result) { modal = null; launcherDraft = null; render(); notice('启动器配置已移除'); }
    return;
  }
  if (['launcher-card-launch', 'launcher-card-configure', 'launcher-card-disable'].includes(act)) {
    const profile = (state.launchers || []).find((entry) => entry.id === id);
    if (!profile) return;
    launcherBusy = true; render();
    const result = await call(act === 'launcher-card-launch' ? 'launchLauncher' : act === 'launcher-card-configure' ? 'configureLauncher' : act === 'launcher-card-disable' ? 'saveLauncher' : 'configureLauncher', act === 'launcher-card-disable' ? { ...profile, serverId: 'disabled', dirServer: '', dirVersion: '' } : id);
    if (result && act === 'launcher-card-disable') {
      const latest = await call('load');
      if (latest) state = latest;
    }
    launcherBusy = false; render(true);
    if (result) notice(act === 'launcher-card-launch' ? result.requested ? `${profile.name}启动器 · 启动请求已提交` : `${profile.name}启动器 · 已打开` : act === 'launcher-card-configure' ? '服务器配置已应用' : '服务器配置已停用，后续启动会保持停用');
    return;
  }
  if (act === 'choose-launcher-exe') {
    const selected = await call('chooseLauncherFile');
    if (selected) {
      launcherDraft = { ...launcherDraft, ...Object.fromEntries(new FormData(document.getElementById('launcher-form'))), launcherExe: selected, currentGamePath: '', currentGameInstalled: false };
      try {
        const current = await window.packageApp.readLauncherConfig({ launcherExe: selected, region: launcherDraft.region });
        launcherDraft.currentGamePath = current.gamePath;
        launcherDraft.currentGameInstalled = current.currentGameInstalled;
        if (current.currentGameInstalled && (!launcherDraft.packageId || launcherDraft.packageId === '__current__')) {
          launcherDraft.packageId = '__current__';
          launcherDraft.pathOnly = true;
        }
      } catch (error) { notice(`无法读取该启动器配置：${error.message}。请手动选择包体。`, true); }
      render();
    }
    return;
  }
  if (act === 'launcher-read-config') {
    const form = document.getElementById('launcher-form');
    const draft = Object.fromEntries(new FormData(form));
    const current = await call('readLauncherConfig', draft);
    if (!current) return;
    launcherDraft = { ...launcherDraft, ...draft, currentGamePath: current.gamePath, currentGameInstalled: current.currentGameInstalled, launcherVersion: current.launcherVersion || draft.launcherVersion, dirServer: current.dirServer || draft.dirServer, dirVersion: current.dirVersion || draft.dirVersion };
    const matching = (state.serverPresets || []).find((entry) => entry.region === draft.region && entry.address === launcherDraft.dirServer && entry.version === launcherDraft.dirVersion);
    launcherDraft.serverId = matching?.id || (launcherDraft.dirServer ? 'custom' : 'current');
    render(); notice('已读取现有配置');
    return;
  }
  if (act === 'queue-select-all') {
    const entries = queuedEntries();
    const allSelected = entries.length > 0 && entries.every((entry) => selectedQueue.has(entry.id));
    selectedQueue.clear();
    if (!allSelected) for (const entry of entries) selectedQueue.add(entry.id);
    render(); return;
  }
  if (act === 'queue-dismiss') { await call('cancel', id); dismissedPendingQueue.add(id); selectedQueue.delete(id); render(); notice('已取消本轮待处理更新；需要时仍可在包体卡片上更新'); return; }
  if (act === 'queue-prioritize' || act === 'queue-prioritize-selected') {
    if (prioritizingQueue) return;
    const ids = act === 'queue-prioritize' ? (id ? [id] : []) : [...selectedQueue];
    const entries = queuedEntries();
    const targets = ids.filter((itemId) => entries.some((entry) => entry.id === itemId));
    if (!targets.length) return;
    prioritizingQueue = true;
    button.disabled = true;
    try {
      const result = await call('prioritizeQueue', targets);
      if (result) {
        notice(result.preempted?.length ? `已提前 ${result.moved.length} 项，${result.preempted.length} 项正在让位；原任务稍后继续` : result.moved?.length ? `已提前 ${result.moved.length} 项；有空位时开始更新` : '所选任务已经在更新或不再排队');
        selectedQueue.clear();
      }
    } finally { prioritizingQueue = false; render(); }
    return;
  }
  if (button.dataset.downloadTab) { downloadTab = button.dataset.downloadTab; render(); return; }
  if (button.dataset.configTable !== undefined) { configView.tableId = button.dataset.configTable; configView.page = 1; configView.result = null; render(); void queryConfigSearch(); return; }
  if (button.dataset.configPage !== undefined) { configView.page = Number(button.dataset.configPage); void queryConfigSearch(); return; }
  if (button.dataset.configCopy !== undefined) { try { await navigator.clipboard.writeText(button.dataset.configCopy); notice('已复制'); } catch { notice('复制失败', true); } return; }
  if (act === 'config-refresh') { void loadConfigSearch(true); return; }
  if (act === 'private-configure') { modal = { kind: 'private', environment: id }; render(); return; }
  if (act === 'private-go-resources') { modal = null; page = 'resources'; render(); return; }
  if (act === 'private-expand') { privateExpanded = privateExpanded === id ? '' : id; render(); return; }
  if (act === 'private-logs') { await call('openPrivateLogs', id); return; }
  if (act === 'private-pipeline') { await call('openPrivatePipeline', id, button.dataset.role); return; }
  if (act === 'private-check') { privateBusy = true; render(); const result = await call('checkPrivate', id); privateBusy = false; if (result) notice(result.failed ? `${result.failed} 项资源检查失败` : '已完成资源更新检查', Boolean(result.failed)); render(); return; }
  if (act === 'private-update') { privateBusy = true; render(); const result = await call('updatePrivate', id); privateBusy = false; if (result) notice(result.failed.length ? result.failed.join('；') : result.started ? `已开始更新 ${result.started} 项资源` : '资源已是最新', Boolean(result.failed.length)); render(); return; }
  if (act === 'private-start') { if (!confirm('启动脚本会先结束本机所有 hive.exe 和 PMServer.exe 进程，继续启动？')) return; privateBusy = true; render(); const result = await call('startPrivate', id); privateBusy = false; if (result) notice(`${id}私服正在启动；请等待连接状态变为运行中`); render(); return; }
  if (act === 'coordinate-open') { toolView = 'coordinate'; render(); document.getElementById('coordinate-input')?.focus(); return; }
  if (act === 'coordinate-back') { toolView = 'list'; render(); return; }
  if (act === 'coordinate-focus') { document.getElementById('coordinate-input')?.focus(); return; }
  if (act === 'coordinate-first-error') { document.querySelector('.coordinate-row-input')?.focus(); document.querySelector('.coordinate-result.invalid')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
  if (act === 'coordinate-clear') { coordinateText = ''; render(); document.getElementById('coordinate-input')?.focus(); return; }
  if (act === 'coordinate-copy' || act === 'coordinate-copy-all') {
    const entries = window.coordinateConverter.parseCoordinateInput(coordinateText).entries;
    const value = act === 'coordinate-copy-all' ? entries.map(entry => entry.command).join('\n') : entries[Number(button.dataset.index)]?.command;
    if (!value) return;
    try { await navigator.clipboard.writeText(value); notice(act === 'coordinate-copy-all' ? `已复制 ${entries.length} 条指令` : '已复制指令'); }
    catch { notice('复制失败', true); }
    return;
  }
  if (button.dataset.page) { page = button.dataset.page; modal = null; root.querySelector('.main').scrollTop = 0; render(); if (page === 'search') void loadConfigSearch(); if (page === 'private') void call('privateStatus'); return; }
  if (button.dataset.settingsTab) { settingsTab = button.dataset.settingsTab; root.querySelector('.main').scrollTop = 0; render(); return; }
  if (button.dataset.cat) { category = button.dataset.cat; render(); return; }
  if (button.dataset.packageFilter) { packageFilter = button.dataset.packageFilter; render(); if (packageFilter === 'updates') await call('checkPackageUpdates'); return; }
  if (button.dataset.mode) { pullMode = button.dataset.mode; render(); return; }
  if (act === 'clear-filters') { category = '全部'; packageFilter = 'all'; pullFilter = 'all'; search = ''; render(); return; }
  if (act === 'check-package' || act === 'refresh-updates') { await call(page === 'private' ? 'privateStatus' : 'checkPackageUpdates', page === 'resources' || page === 'settings' && settingsTab === 'resources' ? 'resource' : undefined); return; }
  if (act === 'toggle-theme') { const next = document.body.dataset.theme === 'dark' ? 'light' : 'dark'; const saved = await call('saveSettings', { theme: next }); if (!saved) return; state.settings = { ...state.settings, theme: next }; if ('otaUrl' in saved) state.otaUrl = saved.otaUrl; delete settingsDraft.theme; applyAppearance(); render(); return; }

  if (act === 'package-menu') {
    const bounds = button.getBoundingClientRect();
    contextMenu = { id, x: bounds.right - 190, y: bounds.bottom + 4 };
    render();
    return;
  }
  if (act === 'rollback') { const item = state.packages.find((entry) => entry.id === id); if (item) { modal = { kind: 'rollback', item }; render(); } return; }
  if (act === 'toggle-presets') { if (settingsTab === 'resources') resourceManagement.expanded = !resourceManagement.expanded; else presetsExpanded = !presetsExpanded; render(); return; }
  if (act === 'select-visible' || act === 'clear-selection') { if (modal?.kind === 'pull') { if (act === 'clear-selection') selectedPresets.clear(); else { const presets = state.presets.filter((item) => (item.kind === 'resource') === Boolean(modal.resource)); presets.filter((item) => (pullRegion === 'all' || (item.region || 'cn') === pullRegion) && `${item.name} ${item.category || ''}`.toLowerCase().includes(pullSearch.toLowerCase())).forEach((item) => selectedPresets.add(item.id)); } render(); } return; }
  if (button.dataset.checkoutMode) { pullCheckoutMode = button.dataset.checkoutMode; render(); return; }
  if (act === 'toggle-transfer') {
    if (expandedTransfers.has(id)) expandedTransfers.delete(id);
    else {
      expandedTransfers.add(id);
      if (!transferLogs.has(id)) {
        void call('readTransferLog', id).then((content) => {
          transferLogs.set(id, content || '暂无输出');
          if (page === 'transfers' && expandedTransfers.has(id)) render();
        });
      }
    }
    render(); return;
  }
  if (act === 'show-transfer-log') { transferLogId = id; render(); return; }
  if (act === 'close-log') { transferLogId = null; render(); return; }
  if (act === 'close') { modal = null; render(); return; }
  if (act === 'toggle-password') { modal.passwordVisible = !modal.passwordVisible; const input = root.querySelector('#field-password'); input.type = modal.passwordVisible ? 'text' : 'password'; button.textContent = modal.passwordVisible ? '隐藏' : '显示'; button.setAttribute('aria-label', modal.passwordVisible ? '隐藏密码' : '显示密码'); return; }
  if (act === 'pin-package') { await call('pinPackage', id); return; }
  if (act === 'toggle-commits') { if (expandedCommits.has(id)) expandedCommits.delete(id); else expandedCommits.add(id); render(); return; }
  if (act === 'multi-launch') { const item = state.packages.find((entry) => entry.id === id); const accounts = state.accounts.filter((entry) => entry.hasPassword).slice(0, 8).map((entry) => entry.id); modal = { kind: 'multi', item, plan: { count: accounts.length || 2, startNumber: 1, accounts, custom: false, width: '', height: '', separateSaves: false } }; render(); return; }
  if (act === 'show-instances') { modal = { kind: 'instances', item: state.packages.find((entry) => entry.id === id) }; render(); return; }
  if (act === 'multi-reset') { modal.plan.accounts = state.accounts.filter((entry) => entry.hasPassword).slice(0, 8).map((entry) => entry.id); modal.plan.count = modal.plan.accounts.length || 2; modal.plan.startNumber = 1; modal.plan.custom = false; modal.plan.width = ''; modal.plan.height = ''; modal.plan.separateSaves = false; render(); return; }
  if (act === 'multi-clear') { modal.plan.accounts = []; modal.plan.count = 1; render(); return; }
  if (act === 'multi-accounts') { modal = null; page = 'settings'; settingsTab = 'accounts'; render(); return; }
  if (act === 'manage-resources') { page = 'settings'; settingsTab = 'resources'; root.querySelector('.main').scrollTop = 0; render(); return; }
  if (act === 'manage-packages') { page = 'settings'; settingsTab = 'packages'; root.querySelector('.main').scrollTop = 0; render(); return; }
  if (act === 'ota-install') { if (otaDownloaded) { modal = { kind: 'ota-restart' }; render(); } return; }
  if (act === 'ota-confirm-install') { if (!otaDownloaded) return; const result = await call('installUpdate', otaDownloaded); if (!result) { modal = null; otaPhase = 'error'; otaMessage = '安装启动失败，请重试'; render(); } return; }
  if (act === 'ota-show-download') { if (otaDownloaded) await call('showDownloadedUpdate', otaDownloaded); return; }
  if (act === 'ota-later') { otaPanelOpen = false; render(); return; }
  if (act === 'ota-toggle') { otaPanelOpen = !otaPanelOpen; render(); return; }
  if (act === 'ota-check') { await checkProgramUpdate(); return; }
  if (act === 'ota-edit-url') { root.querySelector('#ota-url')?.focus(); return; }
  if (act === 'ota-host-toggle') { const result = await call('setOtaHostEnabled', !state.otaHost?.enabled); if (result) { state.otaHost = result; notice(result.status === 'running' ? '本机 OTA 服务已启动' : '本机 OTA 服务已停止'); render(); } return; }
  if (act === 'ota-host-publish') { const result = await call('publishOtaUpdate'); if (result) notice(`已发布 v${result.version}，SHA-256 已生成`); return; }
  if (act === 'ota-download') { if (otaBusy || !otaResult?.available) return; otaPanelOpen = true; otaBusy = true; otaPhase = 'downloading'; otaProgress = 0; otaMessage = '正在下载更新包…'; render(); const result = await call('downloadUpdate'); otaBusy = false; otaDownloaded = result?.path || ''; otaPhase = result ? 'ready' : 'error'; otaMessage = result ? state.portableUpdate ? '下载与校验完成，可安装更新' : '下载完成，请运行便携版完成迁移' : '下载失败，请重试'; if (result && state.portableUpdate) modal = { kind: 'ota-restart' }; render(); return; }
  if (act === 'cancel-scan') { button.disabled = true; button.textContent = '正在停止…'; await call('cancelScan'); return; }
  if (act === 'new-preset' || act === 'new-resource-preset' || act === 'new-account') { modal = { kind: act === 'new-account' ? 'account' : 'preset', draft: act === 'new-resource-preset' ? { kind: 'resource', resourceType: 'config' } : {} }; render(); return; }
  if (['edit-preset', 'edit-account', 'edit-package'].includes(act)) {
    const kind = act.slice(5); const item = state[kind === 'preset' ? 'presets' : `${kind}s`].find((entry) => entry.id === id);
    modal = { kind, item, draft: kind === 'account' ? { username: item.username, password: '' } : null, passwordLoading: kind === 'account' };
    const opening = modal; render();
    if (kind === 'account') { const password = await call('getAccountPassword', id); if (modal === opening) { modal.draft.password = password || ''; modal.passwordLoading = false; render(); } }
    return;
  }
  if (act === 'pull' || act === 'pull-preset') { const resource = id ? state.presets.find((item) => item.id === id)?.kind === 'resource' : false; const presets = state.presets.filter((item) => (item.kind === 'resource') === resource); pullMode = presets.length && !id ? 'preset' : id ? 'preset' : 'custom'; selectedPresets.clear(); if (id) selectedPresets.add(id); pullRegion = 'all'; pullSearch = ''; pullCheckoutMode = 'stable'; modal = { kind: 'pull', resource, presetId: id || presets[0]?.id, folder: '', draft: {} }; render(); return; }
  if (['scan', 'scan-folder', 'resource-scan', 'resource-scan-folder'].includes(act)) { if (scanRunning) return; const resource = act.startsWith('resource-'); const chooseFolder = act.endsWith('-folder'); const folder = chooseFolder ? await call('chooseScanFolder') : ''; if (chooseFolder && !folder) return; const request = ++scanRequest; scanKind = resource ? 'resource' : 'package'; scanRunning = true; scanProgress = null; render(); const result = await call(resource ? 'scanResources' : 'scanLocal', folder ? [folder] : [...(resource ? resourceManagement.drives : selectedScanDrives)]); scanRunning = false; if (request !== scanRequest) return; modal = result ? { kind: 'scan', resource, result } : null; render(); return; }
  if (act === 'import-scan') {
    const resource = Boolean(modal.resource);
    const items = modal.result.found.flatMap((item, index) => document.querySelector(`[data-scan-index="${index}"]`)?.checked ? [resource ? { folder: item.folder } : { folder: item.folder, name: item.name, category: item.category, executable: document.querySelector(`[data-scan-exe="${index}"]`).value, url: item.url || '', pullMode: document.querySelector(`[data-scan-mode="${index}"]`).value }] : []);
    if (!items.length) { notice(`请先勾选${resource ? '资源' : '包体'}`); return; }
    const result = await call(resource ? 'importScannedResources' : 'importScan', items);
    if (result) { modal = null; page = 'settings'; settingsTab = resource ? 'resources' : 'packages'; notice(`已添加 ${result.count} 个${resource ? '资源' : '包体'}`); render(); }
    return;
  }
  if (act === 'choose-folder') { const opening = modal; const folder = await call('chooseFolder'); if (folder && modal === opening) { const input = document.querySelector('[name="folder"]'); if (input) input.value = folder; if (modal?.kind === 'pull') { modal.folder = folder; if (pullMode === 'custom') modal.draft.folder = folder; updatePullFolderPreview(); } } return; }
  if (act === 'cleanup') {
    if (pendingCleanups.has(id) || job(id)) return;
    const name = state.packages.find((item) => item.id === id)?.name || '包体';
    pendingCleanups.add(id);
    render();
    try {
      const result = await call('cleanup', id);
      if (result?.success) notice(`${name}：${result.message}`);
    } finally { pendingCleanups.delete(id); render(); }
    return;
  }
  if (['checkout', 'update', 'repair', 'cancel'].includes(act)) { button.disabled = true; const result = await call(act, id); if (result?.current) notice(page === 'resources' ? '该资源已是最新，无需更新' : '该包体已是最新，无需更新'); render(); return; }
  if (act === 'launch') { const result = await call('launch', id, ''); if (result) { const assigned = Boolean(result.accountName && result.accountName !== '未指定'); notice(`已启动包体${assigned ? `，登录账号 ${result.accountName}${result.loginInputApplied ? '' : '（未确认填写登录框）'}` : ''}`, assigned && !result.loginInputApplied); } return; }
  if (act === 'focus-instance') { const result = await call('focusInstance', id); if (result) notice('已切换到该窗口'); return; }
  if (act === 'stop-instance') { const result = await call('stopInstance', id); if (result) notice(result.alreadyExited ? '进程已退出' : '进程已关闭'); return; }
  if (act === 'open') { await call('openFolder', id); return; }
  if (['remove-preset', 'remove-package', 'remove-account'].includes(act)) { if (!confirm('确定移除？不会删除本地包文件。')) return; const result = await call(`remove${act.slice(7, 8).toUpperCase()}${act.slice(8)}`, id); if (result !== null) { modal = null; render(); } }
});
root.addEventListener('submit', async (event) => {
  const form = event.target;
  const formId = form.getAttribute('id');
  if (!['editor', 'pull-form', 'multi-form', 'rollback-form', 'ota-form', 'launcher-form', 'private-form', 'general-settings'].includes(formId)) return;
  event.preventDefault();
  if (formId === 'rollback-form') {
    const revision = String(new FormData(form).get('revision') || '').trim();
    if (!/^[1-9]\d{0,9}$/.test(revision) || Number(revision) > 2147483647) { notice('请输入有效的 SVN 修订号', true); return; }
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    const result = await call('rollback', modal.item.id, revision);
    if (result?.started) { modal = null; page = 'transfers'; notice(`已开始回退至 r${revision}`); render(); }
    else submit.disabled = false;
    return;
  }
  if (formId === 'private-form') {
    const environment = modal.environment;
    const result = await call('savePrivateProfile', environment, Object.fromEntries(new FormData(form)));
    if (result) { modal = null; notice(`${environment}私服配置已保存`); render(); }
    return;
  }
  if (formId === 'launcher-form') {
    const value = Object.fromEntries(new FormData(form));
    launcherDraft = { ...launcherDraft, ...value }; launcherBusy = true; render();
    const result = await call('saveLauncher', value);
    launcherBusy = false;
    if (result) {
      const latest = await call('load');
      if (latest) state = latest;
      modal = null; launcherDraft = null;
      notice('包体和服务器设置已切换');
    }
    render(true);
    return;
  }
  if (formId === 'general-settings') { for (const name of Object.keys(settingsDraft)) queueSettingSave(name); return; }
  if (formId === 'ota-form') { queueSettingSave('otaUrl'); return; }
  if (formId === 'multi-form') {
    if (modal.busy) return;
    if (modal.plan.startNumber === '') { notice('请填写起始编号', true); return; }
    if (Boolean(modal.plan.width) !== Boolean(modal.plan.height)) { notice('请同时填写分辨率的宽和高，或都留空', true); return; }
    const plan = { ...modal.plan, accounts: [...modal.plan.accounts] };
    modal.busy = true; render();
    notice(`正在启动 ${plan.count} 个实例…`);
    const result = await call('multiLaunch', modal.item.id, plan);
    if (result) {
      const started = result.filter((entry) => entry.ok).length;
      const unverified = result.filter((entry, index) => entry.ok && plan.accounts[index] && entry.instance?.loginInputApplied === false && !/等待|正在填写/.test(entry.instance?.windowStatus || '')).length;
      modal = null; page = 'packages';
      notice(`已启动 ${started}/${result.length} 个实例${started && plan.accounts.length ? '；登录信息正在后台填写' : ''}${unverified ? `；${unverified} 个账号未能确认写入登录框，请查看运行状态` : ''}`, started !== result.length || unverified > 0);
      render();
    }
    else { modal.busy = false; render(); }
    return;
  }
  const value = Object.fromEntries(new FormData(form));
  if (formId === 'pull-form') {
    const checkoutMode = !modal.resource && value.checkoutMode === 'quick' ? 'quick' : 'stable';
    delete value.checkoutMode;
    let result;
    if (pullMode === 'preset') {
      const ids = [...selectedPresets];
      if (!ids.length) { notice(`请先选择要拉取的${modal.resource ? '资源' : '包体'}`, true); return; }
      result = await call('checkoutPresets', ids, value.folder, checkoutMode);
    } else {
      delete value.presetId;
      result = await call('checkoutCustom', value, checkoutMode);
    }
    if (result) { const resource = Boolean(modal.resource); modal = null; selectedPresets.clear(); if (resource) { resourceView.type = 'all'; resourceView.filter = 'all'; resourceView.search = ''; } else { category = '全部'; pullFilter = 'all'; packageFilter = 'all'; search = ''; } page = 'transfers'; downloadTab = 'current'; notice(result?.count ? `已开始拉取 ${result.count} 个${resource ? '资源' : '包体'}` : '已开始拉取'); render(); }
    return;
  }
  if (modal.item) value.id = modal.item.id;
  const method = { preset: 'savePreset', package: 'savePackage', account: 'saveAccount' }[modal.kind];
  const result = await call(method, value);
  if (result) { modal = null; notice('保存成功'); render(); }
});
window.packageApp.onChange((value) => { if (applyIncomingState(value) && !draggingQueue) render(); });
window.packageApp.onUpdateProgress(({ received, total }) => { otaProgress = total ? Math.min(99, Math.round(received / total * 100)) : 0; otaMessage = total ? `正在下载：${otaProgress}%` : `正在下载：${(received / 1048576).toFixed(1)} MB`; document.querySelectorAll('.ota-progress-text').forEach((label) => { label.textContent = otaMessage; }); const trigger = document.querySelector('.app-update-trigger'); if (trigger) trigger.style.setProperty('--ota-progress', `${otaProgress}%`); const bar = document.querySelector('.ota-progress-bar'); if (bar) bar.style.width = `${otaProgress}%`; const percent = document.querySelector('.ota-progress-percent'); if (percent) percent.textContent = otaProgress ? `${otaProgress}%` : '正在接收文件'; });
window.packageApp.onScanProgress((progress) => {
  if (!scanRunning) return;
  scanProgress = progress;
  const count = document.getElementById('scan-count');
  const found = document.getElementById('scan-found');
  const location = document.getElementById('scan-path');
  if (count) count.textContent = progress.scanned;
  if (found) found.textContent = progress.found;
  if (location) { location.textContent = progress.current; location.title = progress.current; }
});
window.packageApp.load().then((value) => { if (!applyIncomingState(value)) return; render(); if (state.otaUrl) setTimeout(() => void checkProgramUpdate(true), 2000); }).catch((error) => notice(error.message, true));
window.packageApp.scanDrives().then((drives) => { scanDrives = drives; selectedScanDrives = new Set([drives.find((drive) => drive.toLowerCase() === 'd:\\') || drives[0]].filter(Boolean)); resourceManagement.drives = new Set(selectedScanDrives); render(); }).catch((error) => notice(error.message, true));
setInterval(() => { if (page === 'private') void call('privateStatus'); }, 5000);
setInterval(() => { if (state.otaUrl) void checkProgramUpdate(true); }, 5 * 60 * 1000);
window.addEventListener('focus', () => { if (state.otaUrl && Date.now() - otaLastCheckedAt > 2 * 60 * 1000) void checkProgramUpdate(true); });
