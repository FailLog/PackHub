// Resources share cards and SVN tasks with packages, while keeping their own view.
const resourceTypes = { server: '战斗服', config: '配置表', other: '其他资源' };
const resourceView = { type: 'all', filter: 'all', search: '' };
const resourceItems = () => state.packages.filter((item) => item.kind === 'resource').sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));

function resourcePage() {
  const all = resourceItems();
  const localItems = all.filter((item) => item.checkedOut && item.sourceType !== 'local');
  const enabled = localItems.filter((item) => item.autoUpdate).length;
  const items = all.filter((item) => (resourceView.type === 'all' || item.resourceType === resourceView.type)
    && `${item.name} ${item.folder} ${item.category || ''}`.toLowerCase().includes(resourceView.search.toLowerCase())
    && (resourceView.filter === 'all' || resourceView.filter === 'updates' && item.updateCheck?.state === 'available' || resourceView.filter === 'updating' && job(item.id)));
  const types = [['all', '全部'], ...Object.entries(resourceTypes)];
  const choices = [['all', '全部'], ['updates', '有更新'], ['updating', '更新中']];
  const tabs = types.map(([type, name]) => `<button class="tab ${resourceView.type === type ? 'active' : ''}" data-resource-type="${type}">${name} <span>${all.filter((item) => type === 'all' || item.resourceType === type).length}</span></button>`).join('');
  return `<div class="package-tools"><label class="package-search">${svgIcon('folder')}<input id="resource-search" type="search" placeholder="搜索资源或目录" aria-label="搜索资源" value="${esc(resourceView.search)}"></label><div class="package-tool-actions"><button class="btn primary" data-act="resource-pull">拉取资源</button></div></div>
    <div class="toolbar package-toolbar"><div class="tabs">${tabs}</div></div>
    <div class="package-filters"><div class="filter-choices">${choices.map(([key, label]) => `<button class="filter-choice ${resourceView.filter === key ? 'active' : ''}" data-resource-filter="${key}" aria-pressed="${resourceView.filter === key}">${filterIcon(key)}<span>${label}</span></button>`).join('')}</div><button class="filter-refresh" data-act="resource-refresh" title="检查资源更新" aria-label="检查资源更新">↻</button>${resourceView.type !== 'all' || resourceView.filter !== 'all' || resourceView.search ? '<button class="filter-clear" data-act="resource-clear">清除筛选</button>' : ''}</div>
    ${items.length ? `<div class="package-list">${items.map(card).join('')}</div>` : all.length ? blank('没有匹配的资源', '试试其他类型或搜索词。') : blank('还没有资源', '点击“拉取资源”获取战斗服、配置表等 SVN 资源。')}`;
}

function resourceFields(item, preset = false, existing = true) {
  return '<input type="hidden" name="kind" value="resource">' + field('资源名称', 'name', item.name)
    + `<div class="field"><label for="resource-type">资源类型</label><select id="resource-type" name="resourceType">${Object.entries(resourceTypes).map(([key, label]) => `<option value="${key}" ${item.resourceType === key ? 'selected' : ''}>${label}</option>`).join('')}</select></div>`
    + field('分支 / 分类', 'category', item.category, false) + (preset || !existing ? field('SVN 地址', 'url', item.url) : '')
    + folderField(item.folder, !preset)
    + (!preset && existing ? '<p class="resource-help">选择已有本地目录即可。若目录是 SVN 工作副本，程序会自动识别地址并支持更新；普通目录可用于配置表搜索。</p>' : '');
}

// Download progress, queue order and cancellation live on the downloads page.
