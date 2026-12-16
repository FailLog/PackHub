const privateEnvironments = ['主干', '预发布', '发布'];
let privateExpanded = '';
let privateBusy = false;
const privateRole = (item, environment, role) => item.kind === 'resource' && item.category === environment && item.region !== 'overseas' && (role === 'battle' ? item.resourceType === 'server' && item.name.includes('战斗服') : item.name.includes('外围服'));
const privateItem = (id) => state.packages.find((item) => item.id === id);
const privateProfile = (environment) => state.privateProfiles?.[environment] || {};

function privatePage() {
  const runtime = state.privateRuntime || {};
  return `<div class="private-grid">${privateEnvironments.map((environment) => {
    const profile = privateProfile(environment);
    const outer = privateItem(profile.outerId);
    const battle = privateItem(profile.battleId);
    const complete = Boolean(outer?.checkedOut && battle?.checkedOut);
    const running = runtime.running && runtime.portOpen && runtime.environment === environment;
    const busy = privateBusy || runtime.starting || [outer, battle].some((item) => item && job(item.id));
    const status = running ? '运行中' : runtime.starting && runtime.environment === environment ? '启动中' : runtime.portOpen ? '端口占用' : runtime.error && runtime.environment === environment ? '启动失败' : complete ? '未启动' : '待配置';
    const resourceLine = (label, item) => `<div class="private-resource"><span>${label} <small>${item?.checkedOut ? '未运行' : '未关联'}</small></span><span class="${item?.updateCheck?.state === 'available' ? 'private-needs-update' : ''}">${item?.updateCheck?.state === 'available' ? '有更新' : item?.checkedOut ? '检查更新' : '未关联'}</span></div>`;
    return `<article class="private-card"><div class="private-card-main"><div class="private-heading"><span class="private-icon">${svgIcon('server')}</span><h2>${environment}</h2><span class="private-status${running ? ' running' : ''}">● ${status}</span></div><div class="private-resources">${resourceLine('外围服', outer)}${resourceLine('战斗服', battle)}</div><div class="private-actions"><button class="btn" data-act="private-configure" data-id="${environment}">配置</button><button class="btn" data-act="private-check" data-id="${environment}" ${busy || !complete ? 'disabled' : ''}>检查更新</button><button class="btn" data-act="private-update" data-id="${environment}" ${busy || !complete || runtime.portOpen ? 'disabled' : ''}>更新</button><button class="btn primary" data-act="private-start" data-id="${environment}" ${busy || !complete || runtime.portOpen ? 'disabled' : ''}>▶ 启动</button></div></div><div class="private-detail"><button class="private-detail-toggle" data-act="private-expand" data-id="${environment}" aria-expanded="${privateExpanded === environment}">${privateExpanded === environment ? '▾' : '▸'} 连接与日志</button>${privateExpanded === environment ? `<div class="private-detail-body"><p>客户端自定义服务器：<strong>127.0.0.1::20013</strong>，随后点击“重登Dir”。请使用对应环境的 Dev 客户端。</p><p>连接其他人的私服时，将地址中的 127.0.0.1 换成对方电脑的 IPv4 地址。</p><div class="private-detail-buttons"><button class="btn" data-act="private-logs" data-id="${environment}" ${outer?.checkedOut ? '' : 'disabled'}>打开日志</button><button class="btn" data-act="private-pipeline" data-id="${environment}" data-role="outer">外围服构建</button><button class="btn" data-act="private-pipeline" data-id="${environment}" data-role="battle">战斗服构建</button></div>${runtime.environment === environment && runtime.error ? `<p class="private-error">${esc(runtime.error)}</p>` : ''}${(state.privateOutput || []).filter((entry) => entry.message.includes(environment)).slice(-4).map((entry) => `<small class="private-log-line">${esc(entry.message)}</small>`).join('')}</div>` : ''}</div></article>`;
  }).join('')}</div>`;
}

function privateEditor() {
  const environment = modal.environment;
  const profile = privateProfile(environment);
  const row = (role, label) => `<label class="private-field">${label}<select name="${role}Id"><option value="">请选择${label}</option>${state.packages.filter((item) => privateRole(item, environment, role)).map((item) => `<option value="${esc(item.id)}" ${profile[`${role}Id`] === item.id ? 'selected' : ''}>${esc(item.name)} · ${esc(item.folder)}</option>`).join('')}</select></label>`;
  return `<div class="modal-overlay"><form id="private-form" class="modal private-modal"><div class="modal-head"><h2>${environment}私服配置</h2><button type="button" class="btn icon" data-act="close" aria-label="关闭">×</button></div><div class="modal-body">${row('outer', '外围服')}${row('battle', '战斗服')}<p class="resource-help">选择已导入的 SVN 资源。启动时自动配置 dsagent.conf 中的战斗服路径，并保存原文件备份。资源目录不能包含中文字符。</p><button type="button" class="btn" data-act="private-go-resources">前往资源页扫描或拉取</button></div><div class="modal-foot"><button type="button" class="btn" data-act="close">取消</button><button type="submit" class="btn primary">保存配置</button></div></form></div>`;
}
