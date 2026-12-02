const configView = { resourceId: '', tableId: '', tables: [], result: null, term: '', page: 1, loading: false, error: '' };
let configRequest = 0;
let configSearchTimer;
let configComposing = false;

function configResources() {
  return state.packages.filter((item) => item.kind === 'resource' && item.resourceType === 'config' && item.checkedOut);
}

function configCards(result) {
  return result?.items.map((item) => {
    const gm = result.table.name.startsWith('GM_');
    const id = item[result.idField] ?? item.row_name ?? '';
    if (gm) {
      const example = item.输入示例;
      const command = item.name || id;
      const server = String(item.is_server_gm) === '1';
      const type = item.前缀 ? `服务端 · 需加 ${item.前缀}` : server ? '服务端 · 前缀待核实' : '客户端';
      const parameter = item.参数 || item.参数格式;
      const fullCommand = item.前缀 ? `${item.前缀} ${command}` : command;
      const gmId = item.id ?? item.row_name;
      return `<article class="config-card gm-card"><div class="gm-card-top"><h2>${esc(item.desc || '未填写中文说明')}</h2><button class="config-copy gm-command-copy" data-config-copy="${esc(fullCommand)}" title="点击复制指令" aria-label="复制指令 ${esc(fullCommand)}">${esc(command)}</button></div><div class="gm-card-meta"><span class="config-gm-type ${server || item.前缀 ? 'server' : 'client'}">${esc(type)}</span>${item.来源 ? `<span class="gm-source">${esc(item.来源)}</span>` : ''}</div><div class="config-card-body">${gmId !== undefined && String(gmId).trim() ? `<div class="config-field"><span>id:</span><button class="config-value-copy" data-config-copy="${esc(gmId)}" title="点击复制 ID">${esc(gmId)}</button></div>` : ''}${['types', 'is_server_gm'].filter((field) => item[field] !== undefined && String(item[field]).trim()).map((field) => `<div class="config-field"><span>${esc(field)}:</span><button class="config-value-copy" data-config-copy="${esc(item[field])}" title="点击复制 ${esc(field)}">${esc(item[field])}</button></div>`).join('')}</div>${parameter ? `<div class="gm-detail"><span>参数</span><p>${esc(parameter)}</p></div>` : ''}${example ? `<div class="gm-detail"><span>输入示例 · 点击复制</span><button class="gm-example-copy" data-config-copy="${esc(example)}" title="点击复制完整输入示例">${esc(example)}</button></div>` : ''}${item.备注 ? `<div class="gm-note"><span>参考说明</span><p>${esc(item.备注)}</p></div>` : ''}</article>`;
    }
    const name = item[result.nameField] ?? id ?? '未命名';
    const rest = result.fields.filter((field) => ![result.idField, result.nameField, 'row_name'].includes(field) && item[field] !== undefined && String(item[field]).trim());
    return `<article class="config-card"><div class="config-card-head"><strong>${esc(name)}</strong>${String(id).trim() ? `<span class="config-card-id"><small>${esc(result.idField || 'id')}</small><button class="config-copy config-id-copy" data-config-copy="${esc(id)}" title="点击复制 ${esc(result.idField || 'ID')}" aria-label="复制 ${esc(result.idField || 'ID')} ${esc(id)}">${esc(id)}</button></span>` : ''}</div><div class="config-card-body">${rest.map((field) => `<div class="config-field"><span>${esc(field)}:</span><button class="config-value-copy" data-config-copy="${esc(item[field])}" title="点击复制 ${esc(field)}">${esc(item[field])}</button></div>`).join('')}</div></article>`;
  }).join('') || '';
}

function configPageButtons(result) {
  return result?.pages > 1 ? `<div class="config-pages"><button class="btn" data-config-page="${Math.max(1, result.page - 1)}" ${result.page <= 1 ? 'disabled' : ''}>上一页</button><span>${result.page} / ${result.pages}</span><button class="btn" data-config-page="${Math.min(result.pages, result.page + 1)}" ${result.page >= result.pages ? 'disabled' : ''}>下一页</button></div>` : '';
}

function configResultsMarkup() {
  const result = configView.result;
  if (configView.error) return `<div class="config-error" role="alert">${esc(configView.error)}</div>`;
  if (configView.loading) return '<div class="config-empty">正在读取配置表…</div>';
  if (!result) return '';
  if (!result.count) return '<div class="config-empty">没有匹配的记录。</div>';
  return `<div class="config-grid ${result.table.name.startsWith('GM_') ? 'gm-grid' : ''}">${configCards(result)}</div>${configPageButtons(result)}`;
}

function configSearchPage() {
  const resources = configResources();
  const source = resources.find((item) => item.id === configView.resourceId);
  const result = configView.result;
  const tableLabels = {
    'Item_道具': '道具', 'RoleSkin_角色皮肤': '角色皮肤',
    'Weapon_武器': '武器', 'Role_角色': '角色', 'GM_指令表': 'GM 指令',
    'SECItem_搜打撤物品表': '搜打撤物品', 'Attribute_玩家属性': '玩家属性'
  };
  const tableLabel = (table) => tableLabels[table.name] || table.name.replace(/^[A-Za-z]+_/, '').replaceAll('_', ' ') || table.name;
  const tabs = configView.tables.map((table) => `<button class="config-tab ${table.id === configView.tableId ? 'active' : ''}" data-config-table="${esc(table.id)}" title="${esc(table.id)}">${esc(tableLabel(table))}</button>`).join('');
  return `<section class="config-search"><div class="config-heading"><div><h1>GM 指令与配置查询</h1><p>查看本地 GM 指令及其参数引用的配置表。文件变更后自动重新解析。</p></div><button class="btn" data-act="config-refresh" ${source ? '' : 'disabled'}>重新转换 / 刷新</button></div>
    <div class="config-source"><label>配置表资源<select id="config-resource"><option value="">请选择资源</option>${resources.map((item) => `<option value="${esc(item.id)}" ${item.id === configView.resourceId ? 'selected' : ''}>${esc(item.name)} · ${esc(item.category || '未分类')}</option>`).join('')}</select></label>${source ? `<small title="${esc(source.folder)}">来源：${esc(source.folder)}</small>` : ''}</div>
    ${!resources.length ? '<div class="config-empty">还没有可用的配置表资源。请先在“资源”页拉取配置表资源。</div>' : !source ? '<div class="config-empty">选择一份配置表资源开始查询。</div>' : `<div class="config-tabs">${tabs}</div>${!configView.tables.length && !configView.loading ? '<div class="config-empty">此资源目录中没有 GM 相关 XLSM 配置表。</div>' : ''}${configView.tableId ? `<div class="config-search-tools"><label>${svgIcon('search')}<input id="config-term" type="search" placeholder="搜索指令、中文说明、参数或 ID" value="${esc(configView.term)}" aria-label="搜索配置表内容"></label><span id="config-result-count">${result ? `匹配 ${result.count} / ${result.total} 条` : ''}</span></div>` : ''}<div class="config-results">${configResultsMarkup()}</div>`}</section>`;
}

function updateConfigResults() {
  const results = root.querySelector('.config-results');
  const count = root.querySelector('#config-result-count');
  const result = configView.result;
  if (count) count.textContent = result ? `匹配 ${result.count} / ${result.total} 条` : '';
  if (!results) return;
  results.innerHTML = configResultsMarkup();
}

async function loadConfigSearch(force = false, silent = false) {
  const resources = configResources();
  if (!resources.some((item) => item.id === configView.resourceId)) configView.resourceId = resources[0]?.id || '';
  const ticket = ++configRequest;
  if (!silent) configView.loading = Boolean(configView.resourceId);
  configView.error = '';
  if (!configView.resourceId) { configView.tables = []; configView.result = null; render(); return; }
  if (!silent) render();
  try {
    const tables = await window.packageApp.configSearchTables(configView.resourceId);
    if (ticket !== configRequest) return;
    const unchanged = silent && configView.result && tables.length === configView.tables.length && tables.every((table, index) => {
      const previous = configView.tables[index];
      return table.id === previous.id && table.size === previous.size && table.modified === previous.modified && table.changed === previous.changed;
    });
    if (unchanged) return;
    configView.tables = tables;
    if (!tables.some((table) => table.id === configView.tableId)) configView.tableId = tables[0]?.id || '';
    if (!silent) render();
    if (configView.tableId) await queryConfigSearch(force, ticket, silent);
    else { configView.loading = false; configView.result = null; render(); }
  } catch (error) {
    if (ticket !== configRequest) return;
    configView.loading = false; configView.error = error.message; configView.result = null; render();
  }
}

async function queryConfigSearch(force = false, existingTicket, silent = false) {
  if (!configView.resourceId || !configView.tableId) return;
  const ticket = existingTicket || ++configRequest;
  if (!silent) configView.loading = true;
  configView.error = '';
  if (!existingTicket && !silent) updateConfigResults();
  try {
    const result = await window.packageApp.configSearchQuery(configView.resourceId, configView.tableId, configView.term, configView.page, force);
    if (ticket !== configRequest) return;
    configView.result = result;
    configView.page = result.page;
    configView.loading = false;
    updateConfigResults();
  } catch (error) {
    if (ticket !== configRequest) return;
    configView.loading = false; configView.error = error.message; configView.result = null; updateConfigResults();
  }
}

setInterval(() => {
  if (document.visibilityState === 'visible' && page === 'search' && configView.resourceId && !configView.loading) void loadConfigSearch(false, true);
}, 60000);
