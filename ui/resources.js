// Resources use the package layout with independent filters and management.
const resourceTypes = { server: '战斗服', config: '配置表', other: '其他资源' };
const resourceView = { type: 'all', filter: 'all', search: '', sort: 'manual' };
const resourceItems = () => state.packages.filter((item) => item.kind === 'resource').sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || (resourceView.sort === 'name' ? a.name.localeCompare(b.name, 'zh-CN') : resourceView.sort === 'priority' ? Number(Boolean(b.autoUpdate)) - Number(Boolean(a.autoUpdate)) : 0));

function resourcePage() {
  const all = resourceItems();
  const updating = (item) => ['checkout', 'update', 'repair'].includes(job(item.id)?.action);
  const items = all.filter((item) => (resourceView.type === 'all' || item.resourceType === resourceView.type)
    && `${item.name} ${item.folder} ${item.category || ''}`.toLowerCase().includes(resourceView.search.toLowerCase())
    && (resourceView.filter === 'all' || resourceView.filter === 'updates' && item.updateCheck?.state === 'available' || resourceView.filter === 'updating' && updating(item)));
  const tabs = [['all', '全部'], ...Object.entries(resourceTypes)].map(([type, name]) => `<button class="tab ${resourceView.type === type ? 'active' : ''}" data-resource-type="${type}">${name} <span>${all.filter((item) => type === 'all' || item.resourceType === type).length}</span></button>`).join('');
  const counts = { updates: all.filter((item) => item.updateCheck?.state === 'available').length, updating: all.filter(updating).length };
  const choices = [['all', '全部'], ['updates', '有更新'], ['updating', '更新中']];
  return `<div class="package-tools"><label class="package-search">${svgIcon('search')}<input id="resource-search" type="search" placeholder="搜索资源" aria-label="搜索资源" value="${esc(resourceView.search)}"></label><div class="package-tool-actions"><button class="btn" data-act="manage-resources">管理</button><button class="btn primary" data-act="resource-pull">拉取资源</button></div></div>
    <div class="toolbar package-toolbar"><div class="tabs">${tabs}</div></div>
    <div class="package-filters"><div class="filter-main"><div class="filter-choices">${choices.map(([key, label]) => `<button class="filter-choice ${resourceView.filter === key ? 'active' : ''}" data-resource-filter="${key}" aria-pressed="${resourceView.filter === key}">${filterIcon(key)}<span>${label}</span>${key === 'all' ? '' : `<span class="filter-count">${counts[key]}</span>`}</button>`).join('')}</div><button class="filter-refresh" data-act="resource-refresh" title="检查资源更新" aria-label="检查资源更新">↻</button>${resourceView.type !== 'all' || resourceView.filter !== 'all' || resourceView.search ? '<button class="filter-clear" data-act="resource-clear">清除筛选</button>' : ''}</div><label class="sort-filter"><select id="resource-sort-mode" aria-label="资源排序方式">${[['manual', '手动排序'], ['priority', '按更新优先级'], ['name', '按名称']].map(([key, label]) => `<option value="${key}" ${resourceView.sort === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label></div>
    ${items.length ? `<div class="package-list">${items.map(card).join('')}</div>` : all.length ? blank('没有匹配的资源', '试试其他类型或搜索词。') : blank('还没有资源', '可拉取资源，或到管理中扫描本地资源。')}`;
}

function resourceFields(item, preset = false, existing = true, custom = false) {
  return '<input type="hidden" name="kind" value="resource">' + field('资源名称', 'name', item.name)
    + `<div class="field"><label for="resource-type">资源类型</label><select id="resource-type" name="resourceType">${Object.entries(resourceTypes).map(([key, label]) => `<option value="${key}" ${item.resourceType === key ? 'selected' : ''}>${label}</option>`).join('')}</select></div>`
    + (custom ? '' : field('分支 / 分类', 'category', item.category, false)) + (preset || !existing ? field('SVN 地址', 'url', item.url) : '')
    + folderField(item.folder, !preset)
    + (!preset && existing ? '<p class="resource-help">选择已有本地目录即可。若目录是 SVN 工作副本，程序会自动识别地址并支持更新；普通目录可用于配置表搜索。</p>' : '');
}

// Download progress, queue order and cancellation live on the downloads page.
