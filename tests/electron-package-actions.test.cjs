const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

// Real Chromium input exercises Fluent's shadow DOM and form submission as well
// as the application's delegated handlers. Backend effects stay inside the fixture.
async function runActions(uiRoot, resultFile) {
  const { app, BrowserWindow, ipcMain } = require('electron');
  const fs = require('node:fs');
  const path = require('node:path');
  const assert = require('node:assert/strict');
  const calls = [], errors = [], results = [];
  let stateListener = null, stateSubscribed = false, perfBaseline = [];
  const fixture = {
    revision: 1,
    packages: [{ id: 'sample', name: '测试包', category: '测试', checkedOut: true,
      folder: 'D:\\Packages\\Sample', executable: 'Client.exe', url: 'https://svn.example.test/trunk', sourceType: 'svn',
      pullMode: 'unknown', metadata: { revision: 25, commits: [{ revision: 1, message: '测试提交' }] }, updateCheck: { state: 'available' } },
      { id: 'resource', kind: 'resource', resourceType: 'config', name: '主干配置表', category: '主干', checkedOut: true, sourceType: 'svn',
        folder: 'D:\\Resources\\Config', url: 'https://svn.example.test/config', pullMode: 'stable', metadata: { revision: 25, commits: [{ revision: 25, date: '2026-11-27T02:00:00Z', message: '更新战斗配置表' }] } }],
    presets: [{ id: 'preset', name: '测试预设', category: '主干', region: 'cn', url: 'https://svn.example.test/trunk', executable: 'Client.exe', checkoutSubpath: 'Dist\\Dev' },
      { id: 'overseas-preset', name: '主干 海外 开发包', category: '主干', region: 'overseas', pending: true, url: '', executable: 'WindowsNoEditor\\Strinova.exe' },
      { id: 'resource-preset', kind: 'resource', resourceType: 'config', name: '主干配置表 CSV', category: '主干', region: 'cn', url: 'https://svn.example.test/config', executable: '' }],
    accounts: [{ id: 'account-a', name: '账号 A', username: 'user-a', hasPassword: true },
      { id: 'account-b', name: '账号 B', username: 'user-b', hasPassword: true }],
    jobs: [], transfers: [], instances: [], launching: [],
    launchers: [], serverPresets: [], settings: {}, svn: true
  };
  let win;
  ipcMain.handle('fixture', (_, method, ...args) => {
    if (method === 'load') {
      const snapshot = structuredClone(fixture);
      return new Promise(resolve => setTimeout(() => resolve(snapshot), 100));
    }
    if (method === 'scanDrives') return ['D:\\'];
    calls.push([method, ...args]);
    if (method === 'chooseFolder') return 'D:\\Resources\\Chosen';
    if (method === 'chooseLauncherFile') return 'E:\\LocalLauncher\\Calabiyau.exe';
    if (method === 'chooseOfficialGameFile') return 'E:\\InstalledGame\\Calabiyau.exe';
    if (method === 'readLauncherConfig') return { launcherVersion: '1.2.3.4', gamePath: 'E:\\LocalGame', currentGameInstalled: true, dirServer: '', dirVersion: '' };
    if (method === 'saveLauncher') {
      const profile = { ...args[0], id: args[0].id || 'new-launcher' };
      fixture.launchers = [...fixture.launchers.filter((entry) => entry.id !== profile.id), profile];
      return profile;
    }
    if (method === 'configSearchTables') return [{ id: 'Item_道具.xlsm', name: 'Item_道具', size: 100, modified: 1, changed: 1 }, { id: 'Role_角色.xlsm', name: 'Role_角色', size: 100, modified: 1, changed: 1 }];
    if (method === 'configSearchQuery') return { table: { id: 'Item_道具.xlsm', name: 'Item_道具', size: 100, modified: 1, changed: 1 }, fields: ['row_name', 'id', 'name', 'remark', 'quality'], idField: 'id', nameField: 'name', count: !args[2] || '测试道具'.includes(args[2]) ? 1 : 0, total: 1, page: 1, pages: 1, items: !args[2] || '测试道具'.includes(args[2]) ? [{ row_name: 1, id: 1001, name: '测试道具', remark: '来自资源', quality: 0 }] : [] };
    if (method === 'getAccountPassword') return 'test-password';
    if (method === 'readTransferLog') return '第一行日志\n第二行日志';
    if (method === 'checkUpdate') return { version: '0.2.7', available: true };
    if (method === 'downloadUpdate') return { path: 'D:\\Updates\\PackageLauncher-0.2.7.exe', version: '0.2.7' };
    if (method === 'multiLaunch') return [{ ok: true }];
    if (method === 'rollback') return { started: true };
    if (method === 'scanLocal') return { roots: ['D:\\'], scanned: 12, found: [{ name: '发现的包', folder: 'D:\\Found', executable: 'Client.exe', pullMode: 'unknown' }] };
    if (method === 'scanResources') return { roots: ['D:\\'], scanned: 12, found: [{ name: '主干 外围服', category: '主干', resourceType: 'other', folder: 'D:\\FoundResource', url: 'https://svn.example.test/outer' }] };
    if (method === 'savePrivateProfile') return { outerId: args[1].outerId, battleId: args[1].battleId };
    if (method === 'privateStatus') return { portOpen: false };
    if (method === 'checkPrivate') return { checked: 2, failed: 0 };
    if (method === 'updatePrivate') return { started: 2, failed: [] };
    if (method === 'startPrivate') return { started: true };
    return { success: true, count: 1, message: '完成' };
  });
  ipcMain.on('fixture:change', (_event, value) => stateListener?.(value));
  ipcMain.on('fixture:subscribed', () => { stateSubscribed = true; });
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  try {
    await app.whenReady();
    win = new BrowserWindow({ show: false, width: 1400, height: 1000,
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true } });
    const js = source => win.webContents.executeJavaScript(source);
    win.webContents.on('console-message', (_, level, message) => { if (level >= 3) errors.push(message); });
    await win.loadFile(path.join(uiRoot, 'index.html'));
    await js(`window.addEventListener('error', e => window.__errors.push(e.message)); window.addEventListener('unhandledrejection', e => window.__errors.push(String(e.reason))); window.__errors = [];`);
    for (let i = 0; !stateSubscribed && i < 40; i++) await delay(10);
    assert.equal(stateSubscribed, true, 'renderer registers the state listener before loading its snapshot');
    win.webContents.send('fixture:change', { ...structuredClone(fixture), revision: 2, instances: [{ packageId: 'sample', state: 'running' }] });
    const waitFor = async (source, label) => {
      for (let i = 0; i < 80; i++) { if (await js(source)) return; await delay(25); }
      throw new Error(label + ': ' + JSON.stringify(await js('window.__errors')));
    };
    await waitFor(`!!document.querySelector('.package-row')`, 'initial card');
    await delay(140);
    assert.match(await js(`document.querySelector('.run-status')?.textContent || ''`), /运行中/, 'a late stale initial snapshot must not replace a newer running-state event: ' + JSON.stringify(await js(`({revision:state.revision,instances:state.instances,status:document.querySelector('.package-row')?.textContent})`)));
    win.webContents.send('fixture:change', { ...structuredClone(fixture), revision: 3, instances: [] });
    await waitFor(`!document.querySelector('.run-status')`, 'reset initial running fixture');
    perfBaseline = await js(`(async () => {
      const original = state;
      state = { ...state, packages: Array.from({length:30}, (_,i) => ({...original.packages[0], id:'perf-'+i, name:'Perf package '+i, folder:'D:/Fixture/'+i})), jobs: Array.from({length:2}, (_,i)=>({id:'perf-'+i, action:'update', state:'running', processed:0, message:'Starting'})), transfers: Array.from({length:2}, (_,i)=>({id:'perf-transfer-'+i, packageId:'perf-'+i, packageName:'Perf package '+i, action:'update', mode:'quick', state:'running', total:100, totalBytes:1000000, processed:0, bytes:0, speed:0, events:[]})) };
      const results=[];
      for (const target of ['packages','transfers','settings']) {
        page=target; settingsTab='general'; render(true);
        const durations=[]; let removed=0;
        const observer=new MutationObserver(entries=>{for(const entry of entries) removed+=entry.removedNodes.length});
        observer.observe(root,{childList:true,subtree:true});
        const started=performance.now();
        for(let tick=1;tick<=40;tick++) {
          state.jobs.forEach(job=>{job.processed=tick; job.message='file-'+tick});
          state.transfers.forEach(transfer=>{transfer.processed=tick; transfer.bytes=tick*10000; transfer.speed=40000; transfer.message='file-'+tick; transfer.events.push({message:transfer.message})});
          const before=performance.now(); render(); document.querySelector('.main').getBoundingClientRect(); durations.push(performance.now()-before);
          await new Promise(resolve=>setTimeout(resolve,0));
        }
        await new Promise(resolve=>queueMicrotask(resolve)); observer.disconnect(); durations.sort((a,b)=>a-b);
        results.push({page:target, updates:40, p50Ms:Number(durations[20].toFixed(2)), p95Ms:Number(durations[38].toFixed(2)), renderTotalMs:Number(durations.reduce((a,b)=>a+b,0).toFixed(2)), elapsedMs:Number((performance.now()-started).toFixed(2)), removedNodes:removed});
      }
      state=original; page='packages'; render(true); return results;
    })()`);
    async function click(selector, button = 'left') {
      const point = await js(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) throw new Error('Missing control: ' + ${JSON.stringify(selector)}); e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)}; })()`);
      win.webContents.sendInputEvent({ type: 'mouseDown', ...point, button, clickCount: 1 });
      win.webContents.sendInputEvent({ type: 'mouseUp', ...point, button, clickCount: 1 });
      await delay(80);
    }
    async function check(name, scenario) {
      try {
        await js(`modal = null; contextMenu = null; page = 'packages'; render(true);`);
        await scenario();
        results.push({ name, ok: true });
      } catch (error) { results.push({ name, ok: false, error: error.stack }); }
    }
    const called = method => calls.filter(entry => entry[0] === method).at(-1);
    await check('all dropdowns survive background refresh until selection ends', async () => {
      for (const [prepare, selector] of [
        [`page = 'settings'; settingsTab = 'general'; render(true)`, '#app-theme'],
        [`page = 'search'; render(true)`, '#config-resource'],
        [`page = 'launcher'; modal = { kind: 'launcher' }; launcherDraft = {}; render(true)`, '#launcher-region']
      ]) {
        const before = await js(`(() => { ${prepare}; const select = document.querySelector(${JSON.stringify(selector)}); if (!select) throw new Error('Missing select'); select.focus(); window.__dropdownUnderTest = select; render(); return { connected: select.isConnected, focused: document.activeElement === select, pending: pendingFilterRender }; })()`);
        assert.deepEqual(before, { connected: true, focused: true, pending: true }, `${selector} should survive background refresh`);
        await js(`window.__dropdownUnderTest.blur(); window.__dropdownUnderTest.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))`);
        await delay(80);
        assert.equal(await js(`pendingFilterRender`), false, `${selector} should flush pending refresh after blur`);
      }
      await js(`modal = null; launcherDraft = null;`);
    });
    await check('package filters stay open during state refresh and accounts use compact rows', async () => {
      await js(`(() => { const select = document.querySelector('#pull-filter'); window.__openFilter = select; select.focus(); state.jobs = [{ id: 'sample', action: 'update', state: 'running' }]; render(); })()`);
      assert.equal(await js(`document.querySelector('#pull-filter') === window.__openFilter`), true, 'background refresh must keep the open select mounted');
      assert.equal(await js(`getComputedStyle(document.querySelector('#pull-filter')).outlineStyle`), 'none', 'dropdown focus must not draw the red outline');
      assert.equal(await js(`document.querySelector('[data-package-filter="updating"] .filter-count').textContent`), '0', 'the refresh waits until selection finishes');
      await js(`(() => { const select = document.querySelector('#pull-filter'); select.value = 'unknown'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      assert.equal(await js(`document.querySelector('#pull-filter').value`), 'unknown');
      assert.equal(await js(`document.querySelector('[data-package-filter="updating"] .filter-count').textContent`), '1');
      await click('[data-package-filter="updating"]');
      assert.equal(await js(`document.querySelectorAll('.package-row').length`), 1);
      assert.equal(await js(`document.querySelector('.package-row').dataset.packageId`), 'sample');
      await js(`state.jobs = [{ id: 'sample', action: 'update', state: 'queued' }]; render();`);
      assert.equal(await js(`document.querySelector('[data-package-filter="updating"] .filter-count').textContent`), '0', 'queued updates are not yet updating');
      const blurState = await js(`(() => { const select = document.querySelector('#sort-mode'); select.focus(); state.jobs = [{ id: 'sample', action: 'update', state: 'running' }]; render(); const before = { focused: document.activeElement === select, pending: pendingFilterRender }; select.blur(); select.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); return before; })()`);
      assert.deepEqual(blurState, { focused: true, pending: true });
      await delay(100);
      assert.equal(await js(`document.querySelector('[data-package-filter="updating"] .filter-count')?.textContent`), '1', JSON.stringify(await js(`({ active: document.activeElement?.id, pendingFilterRender, page, jobs: state.jobs })`)));
      await click('[data-page="settings"]');
      await click('[data-settings-tab="accounts"]');
      assert.equal(await js(`document.querySelectorAll('.account-row').length`), 2);
      assert.equal(await js(`document.querySelector('.account-row-main span').textContent`), '••••••••');
      assert.equal(await js(`document.querySelectorAll('.account-row-actions button').length`), 4);
      if (process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR) {
        fs.mkdirSync(process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR, { recursive: true });
        await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        fs.writeFileSync(path.join(process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR, 'accounts-list.png'), (await win.webContents.capturePage()).toPNG());
      }
      await click('.account-row [data-act="edit-account"]');
      await waitFor(`document.querySelector('#field-password')?.value === 'test-password'`, 'account editor password');
      assert.equal(called('getAccountPassword')?.[1], 'account-a');
      await js(`state.jobs = []; pullFilter = 'all'; packageFilter = 'all';`);
    });
    await check('search page queries selected config resource and refreshes', async () => {
      await click('[data-page="search"]');
      await waitFor(`!!document.querySelector('.config-card')`, 'config search card');
      assert.equal(await js(`document.querySelector('.config-card strong').textContent`), '测试道具');
      assert.equal(called('configSearchTables')?.[1], 'resource');
      const beforeComposition = calls.filter(entry => entry[0] === 'configSearchQuery').length;
      await js(`(() => { const input = document.querySelector('#config-term'); window.__imeInput = input; input.focus(); input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' })); input.value = '中文参数'; input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true, data: '中文参数' })); })()`);
      await delay(240);
      assert.equal(calls.filter(entry => entry[0] === 'configSearchQuery').length, beforeComposition, 'composition text must not trigger a search before IME commits');
      await js(`document.querySelector('#config-term').dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '中文参数' }))`);
      await delay(240);
      assert.equal(called('configSearchQuery')?.[3], '中文参数', 'IME commit must trigger a search with the committed Chinese text');
      assert.equal(await js(`document.querySelector('#config-term') === window.__imeInput`), true, 'result updates must keep the same search input node');
      assert.equal(await js(`document.activeElement?.id === 'config-term' && document.querySelector('#config-term').value === '中文参数'`), true, 'query result update must preserve search focus and Chinese text');
      await click('[data-config-table="Role_角色.xlsm"]');
      assert.equal(await js(`document.querySelector('#config-term').value`), '中文参数', 'switching config table tabs must keep the current query');
      assert.equal(called('configSearchQuery')?.[2], 'Role_角色.xlsm');
      assert.equal(called('configSearchQuery')?.[3], '中文参数', 'the new table is queried with the current search text');
      await click('[data-config-table="Item_道具.xlsm"]');
      assert.equal(await js(`document.querySelector('#config-term').value`), '中文参数', 'switching back must keep the current query');
      await js(`document.querySelector('#config-term').value = '不存在'; document.querySelector('#config-term').dispatchEvent(new Event('input', { bubbles: true }));`);
      await delay(240);
      assert.equal(called('configSearchQuery')?.[3], '不存在');
      await click('[data-act="config-refresh"]');
      for (let i = 0; i < 20 && called('configSearchQuery')?.[5] !== true; i++) await delay(25);
      assert.equal(called('configSearchQuery')?.[5], true);
      await js(`window.__copied=[]; Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.__copied.push(value)}}})`);
      await js(`configView.term=''; document.querySelector('#config-term').value=''; queryConfigSearch()`);
      await waitFor(`!configView.loading && document.querySelector('.config-card')?.textContent.includes('测试道具')`, 'cleared search result');
      await click('.config-card .config-id-copy');
      assert.equal(await js(`window.__copied.at(-1)`), '1001', 'clicking the visible ID copies its number');
      await click('.config-card .config-field .config-value-copy');
      assert.equal(await js(`window.__copied.at(-1)`), '来自资源', 'other table values can also be copied');
      await click('.config-card .config-field:last-child .config-value-copy');
      assert.equal(await js(`window.__copied.at(-1)`), '0', 'zero stays visible and copyable');
      if (process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR) {
        fs.mkdirSync(process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR, { recursive: true });
        await js(`document.querySelector('.toast')?.remove(); new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
        fs.writeFileSync(path.join(process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR, 'search-item-copy.png'), (await win.webContents.capturePage()).toPNG());
      }
      await js(`configView.result={table:{name:'GM_指令表'},idField:'name',nameField:'desc',fields:['id','name','desc'],count:1,total:1,page:1,pages:1,items:[{id:7,name:'SetMyLocation',desc:'传送到指定坐标',前缀:'svrcmd',输入示例:'svrcmd SetMyLocation "112,123,111"'}]}; updateConfigResults();`);
      await click('.gm-command-copy');
      assert.equal(await js(`window.__copied.at(-1)`), 'svrcmd SetMyLocation', 'clicking the command copies its required prefix');
      await click('.gm-card .config-value-copy');
      assert.equal(await js(`window.__copied.at(-1)`), '7');
      await click('.gm-example-copy');
      assert.equal(await js(`window.__copied.at(-1)`), 'svrcmd SetMyLocation "112,123,111"');
      await js(`configView.tables=[{id:'GM_指令表.xlsm',name:'GM_指令表'}];configView.tableId='GM_指令表.xlsm';configView.result.items = Array.from({length:20},(_,index)=>({id:index+1,name:['GiveWeapon','ChangeRole','SetCharacterSkinID','SetMyLocation'][index%4],desc:['更换武器','更换角色','切换角色皮肤','传送到指定坐标'][index%4],types:'("Character")',is_server_gm:1,...(index===3?{前缀:'svrcmd',输入示例:'svrcmd SetMyLocation "112,123,111"'}:{})})); configView.result.count=20; configView.result.total=148; render();`);
      assert.equal(await js(`document.querySelectorAll('.config-results .config-card').length`), 20, 'the scrolling fixture must stay visible');
      const topBeforeScroll = await js(`({ heading:document.querySelector('.config-heading').getBoundingClientRect().top, search:document.querySelector('.config-search-tools').getBoundingClientRect().top })`);
      const scrollState = await js(`(() => { const list=document.querySelector('.config-results'); list.scrollTop=500; return {listTop:list.scrollTop, mainTop:document.querySelector('.main').scrollTop, heading:document.querySelector('.config-heading').getBoundingClientRect().top, search:document.querySelector('.config-search-tools').getBoundingClientRect().top}; })()`);
      assert.ok(scrollState.listTop > 0, 'result cards must have their own scroll area');
      assert.equal(scrollState.mainTop, 0, 'the outer page must stay fixed');
      assert.ok(Math.abs(scrollState.heading - topBeforeScroll.heading) <= 1 && Math.abs(scrollState.search - topBeforeScroll.search) <= 1, 'heading and search controls stay fixed while cards scroll');
      if (process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR) {
        fs.mkdirSync(process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR, { recursive: true });
        await js(`document.querySelector('.toast')?.remove(); new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
        assert.equal(await js(`document.querySelectorAll('.config-results .config-card').length`), 20, 'screenshot must show all injected cards');
        fs.writeFileSync(path.join(process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR, 'search-scroll.png'), (await win.webContents.capturePage()).toPNG());
        await js(`document.querySelector('.config-results').scrollTop=0; document.querySelector('.toast')?.remove(); new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
        fs.writeFileSync(path.join(process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR, 'search-grid.png'), (await win.webContents.capturePage()).toPNG());
        win.setSize(980, 760);
        await js(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
        assert.equal(await js(`document.body.scrollWidth > innerWidth || document.querySelector('.main').scrollWidth > document.querySelector('.main').clientWidth`), false, 'search grid must fit a narrow window');
        fs.writeFileSync(path.join(process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR, 'search-grid-narrow.png'), (await win.webContents.capturePage()).toPNG());
        const narrowScroll = await js(`(() => { const heading=document.querySelector('.config-heading'); const top=heading.getBoundingClientRect().top; const list=document.querySelector('.config-results'); list.scrollTop=400; return {listTop:list.scrollTop, mainTop:document.querySelector('.main').scrollTop, headingShift:heading.getBoundingClientRect().top-top}; })()`);
        assert.ok(narrowScroll.listTop > 0 && narrowScroll.mainTop === 0 && Math.abs(narrowScroll.headingShift) <= 1, 'narrow search page also scrolls only its results');
        await js(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
        fs.writeFileSync(path.join(process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR, 'search-scroll-narrow.png'), (await win.webContents.capturePage()).toPNG());
        win.setSize(1400, 1000);
      }
      await click('[data-page="packages"]');
      assert.equal(await js(`configView.term`), '', 'leaving search clears the page-scoped query cache');
      await click('[data-page="search"]');
      await waitFor(`!!document.querySelector('#config-term')`, 'search page after returning');
      assert.equal(await js(`document.querySelector('#config-term').value`), '', 'returning to search starts with an empty query');
    });
    await check('pending update can be dismissed from the queue without changing the package', async () => {
      await js(`state.packages.find(item => item.id === 'resource').updateCheck = {state:'available'};`);
      await click('[data-page="transfers"]');
      await waitFor(`!!document.querySelector('[data-queue-kind="pending"]')`, 'pending queue entry');
      assert.equal(await js(`!!document.querySelector('[data-queue-id="resource"]')`), false, 'resource updates must stay on the resource card instead of waiting in the package queue');
      assert.equal(await js(`document.querySelector('[data-queue-kind="pending"] [data-act="queue-dismiss"]')?.textContent`), '取消排队');
      await click('[data-queue-kind="pending"] [data-act="queue-dismiss"]');
      assert.equal(called('cancel')?.[1], 'sample', 'cancel must reach the automatic update scheduler');
      assert.equal(await js(`!!document.querySelector('[data-queue-kind="pending"]')`), false);
      assert.equal(await js(`state.packages.find(item => item.id === 'sample').updateCheck.state`), 'available', 'dismissing the list entry must keep the update available on its package card');
    });
    await check('titlebar blank space drags while controls stay clickable', async () => {
      const regions = await js(`(() => {
        const region = selector => getComputedStyle(document.querySelector(selector)).webkitAppRegion;
        return {
          bar: region('.app-titlebar'), actions: region('.titlebar-actions'),
          auto: region('#all-auto-update'), refresh: region('[data-act="refresh-updates"]'),
          theme: region('[data-act="toggle-theme"]'), controls: region('.window-controls'),
          blank: region('.breadcrumb')
        };
      })()`);
      assert.equal(regions.bar, 'drag', 'the titlebar must move the window');
      assert.equal(regions.blank, 'drag', 'blank titlebar space must move the window');
      for (const name of ['actions', 'auto', 'refresh', 'theme', 'controls']) assert.notEqual(regions[name], 'drag', name + ' must remain clickable');
      await click('[data-act="refresh-updates"]');
      assert.equal(called('checkPackageUpdates')?.[0], 'checkPackageUpdates', 'refresh button must dispatch');
      await click('[data-act="toggle-theme"]');
      assert.ok(called('saveSettings'), 'theme toggle must dispatch');
      await click('#all-auto-update');
      assert.ok(called('setAllAutoUpdate'), 'auto-update switch must dispatch');
    });
    await check('auto-update toggle persists visually across pages and history expands the full log', async () => {
      await js(`state.packages.find(item => item.id === 'sample').autoUpdate = true; page = 'packages'; render();`);
      assert.equal(await js(`document.querySelector('#all-auto-update').checked`), true);
      await click('[data-page="transfers"]');
      assert.equal(await js(`document.querySelector('#all-auto-update').checked`), true);
      await js(`state.transfers = [{ id: 'history-fixture', packageId: 'sample', packageName: '测试包', action: 'update', state: 'done', events: [] }]; downloadTab = 'history'; render();`);
      await click('[data-act="toggle-transfer"]');
      await waitFor(`document.querySelector('.history-log')?.textContent.includes('第二行日志')`, 'expanded full log');
      assert.equal(await js(`!!document.querySelector('.recent-transfers')`), false);
      await js(`state.transfers = []; state.packages.find(item => item.id === 'sample').autoUpdate = false; expandedTransfers.clear(); downloadTab = 'current'; page = 'packages'; render();`);
    });
    await check('missing preset path can be replaced by a local launcher and saved', async () => {
      await js(`state.launchers = [{ id: 'local-cn', name: '国服', region: 'cn', launcherExe: '', packageId: '', pathOnly: true, serverId: 'current', launcherInstalled: false, currentGameInstalled: false }]; page = 'launcher'; render(true)`);
      assert.match(await js(`document.querySelector('.launcher-card-footer').textContent`), /请设置本机启动器路径/);
      await click('[data-act="launcher-edit"]');
      await click('[data-act="choose-launcher-exe"]');
      assert.equal(await js(`document.querySelector('#launcher-exe').value`), 'E:\\LocalLauncher\\Calabiyau.exe');
      assert.equal(await js(`document.querySelector('#launcher-package').value`), '__current__');
      await click('#launcher-form button[type="submit"]');
      await waitFor(`modal === null`, 'launcher saved');
      assert.deepEqual(called('saveLauncher')?.[1]?.launcherExe, 'E:\\LocalLauncher\\Calabiyau.exe');
      assert.equal(called('saveLauncher')?.[1]?.packageId, '__current__');
      await js(`state.launchers = []; render(true)`);
    });
    await check('official game can be selected outside the preset installation path', async () => {
      await js(`state.launchers = [{ id: 'local-cn', name: '国服', region: 'cn', launcherExe: 'E:\\LocalLauncher\\Calabiyau.exe', packageId: 'sample', launcherInstalled: true }]; page = 'launcher'; render(true)`);
      await click('[data-act="launcher-edit"]');
      assert.equal(await js(`!!document.querySelector('[data-act="choose-official-game"]')`), false);
      await js(`(() => { const select = document.querySelector('#launcher-package'); select.value = '__browse_official__'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await waitFor(`document.querySelector('#launcher-package')?.value === '' && document.querySelector('input[name="officialGamePath"]')?.value === 'E:\\\\InstalledGame'`, 'official game selected');
      assert.equal(await js(`document.querySelector('#launcher-package').value`), '');
      assert.equal(await js(`document.querySelector('#launcher-server-id').value`), 'disabled');
      await click('#launcher-form button[type="submit"]');
      assert.equal(called('saveLauncher')?.[1]?.officialGamePath, 'E:\\InstalledGame');
      await js(`state.launchers = []; render(true)`);
    });
    await check('saved launcher package and server appear on its card immediately', async () => {
      const originalExecutable = fixture.packages[0].executable;
      fixture.packages[0].executable = 'Calabiyau.exe';
      fixture.launchers = [{ id: 'live-cn', name: '国服', region: 'cn', launcherExe: 'D:\\Launcher\\Calabiyau.exe', officialGamePath: 'D:\\Launcher\\Game', packageId: '', serverId: 'disabled', launcherVersion: '1.2.3.4' }];
      fixture.serverPresets = [{ id: 'cn-trunk', region: 'cn', name: '主干服', address: 'example.test:20013', version: '1.2.3.4' }];
      await js(`(async () => { state = await window.packageApp.load(); page = 'launcher'; render(true); })()`);
      assert.match(await js(`document.querySelector('.launcher-card-body strong').textContent`), /官方包体/);
      await click('[data-act="launcher-edit"]');
      await js(`(() => { const select = document.querySelector('#launcher-package'); select.value = 'sample'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await js(`(() => { const select = document.querySelector('#launcher-server-id'); select.value = 'cn-trunk'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await click('#launcher-form button[type="submit"]');
      await delay(150);
      const cardState = await js(`({ modal: modal?.kind || null, saved: state.launchers[0], title: document.querySelector('.launcher-card-body strong')?.textContent, formValid: document.querySelector('#launcher-form')?.checkValidity(), errors: window.__errors })`);
      assert.equal(cardState.title, '测试包', JSON.stringify({ cardState, lastSave: called('saveLauncher') }));
      assert.match(await js(`document.querySelector('.launcher-card-body small').textContent`), /主干服.*example\.test:20013/);
      fixture.launchers = []; fixture.serverPresets = []; fixture.packages[0].executable = originalExecutable;
      await js(`(async () => { state = await window.packageApp.load(); render(true); })()`);
    });
    await check('multi launch opens, account count follows selection, and submits', async () => {
      await click('[data-act="multi-launch"]');
      await waitFor(`!!document.querySelector('#multi-form')`, 'multi form');
      assert.deepEqual(await js(`modal.plan.accounts`), ['account-a', 'account-b'], 'saved accounts are selected by default');
      assert.equal(await js(`document.querySelector('#multi-saves').checked`), true, 'selected accounts use separate saves');
      await click('[data-act="multi-clear"]');
      await click('[data-multi-choice="account-b"]');
      await click('[data-multi-choice="account-a"]');
      assert.deepEqual(await js(`modal.plan.accounts`), ['account-a', 'account-b'], 'selection order follows the saved account pool');
      await click('[data-act="multi-clear"]');
      const rangeBounds = await js(`(() => { const r = document.querySelector('#multi-count').getBoundingClientRect(); return { x:r.x, y:Math.round(r.y+r.height/2), width:r.width }; })()`);
      const rangePoint = value => ({ x: Math.round(rangeBounds.x + 14 + (rangeBounds.width - 28) * (value - 1) / 7), y: rangeBounds.y });
      win.webContents.debugger.attach('1.3');
      await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', ...rangePoint(2), button: 'left', buttons: 1, clickCount: 1 });
      for (const value of [3, 5, 8]) { await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...rangePoint(value), button: 'left', buttons: 1 }); await delay(40); }
      await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', ...rangePoint(8), button: 'left', buttons: 0, clickCount: 1 });
      win.webContents.debugger.detach();
      await delay(80);
      assert.equal(await js('modal.plan.count'), 8, 'drag keeps updating until release');
      await js(`document.querySelector('#multi-count').focus()`);
      for (const keyCode of ['Home', 'End', 'Left', 'Left', 'Left', 'Left']) {
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode });
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode });
        await delay(25);
      }
      assert.equal(await js('modal.plan.count'), 4, 'keyboard retains focus and updates quantity');
      assert.equal(await js(`document.querySelectorAll('.preview-window').length`), 4);
      if (process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR) {
        await js(`document.querySelector('#multi-count').blur(); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        await delay(100);
        fs.mkdirSync(process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR, { recursive: true });
        for (const [name, selector] of [['multi-slider', '.multi-count-control'], ['multi-dialog', '.multi-modal']]) {
          const rect = await js(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)}; })()`);
          fs.writeFileSync(path.join(process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR, name + '.png'), (await win.webContents.capturePage(rect)).toPNG());
        }
      }
      await click('[data-act="multi-reset"]');
      assert.equal(await js('modal.plan.count'), 2);
      assert.equal(await js(`document.querySelector('#multi-saves').checked`), true);
      await click('[data-multi-choice="account-b"]');
      assert.deepEqual(await js(`({count:modal.plan.count, preview:document.querySelectorAll('.preview-window').length, disabled:document.querySelector('#multi-count').disabled})`), { count: 1, preview: 1, disabled: true });
      await click('[data-multi-choice="account-b"]');
      await click('#multi-form [type="submit"]');
      assert.deepEqual(called('multiLaunch')?.slice(1, 2), ['sample']);
      assert.deepEqual(called('multiLaunch')[2].accounts, ['account-a', 'account-b']);
    });
    await check('details preserves unknown mode, saves edits and closes', async () => {
      await click('[data-act="edit-package"]');
      await waitFor(`!!document.querySelector('#editor')`, 'details form');
      assert.equal(await js(`document.querySelector('#field-pull-mode').value`), 'unknown');
      await js(`document.querySelector('[name="name"]').value = '已编辑'; document.querySelector('#field-pull-mode').value = 'quick';`);
      await click('#editor [type="submit"]');
      assert.equal(called('savePackage')?.[1].name, '已编辑');
      assert.equal(called('savePackage')?.[1].pullMode, 'quick');
      assert.equal(await js(`!!document.querySelector('#editor')`), false);
    });
    await check('folder, commit expansion, update, automatic updates and launch dispatch', async () => {
      await click('[data-act="open"]'); assert.equal(called('openFolder')?.[1], 'sample');
      await click('[data-act="toggle-commits"]'); assert.equal(await js(`!!document.querySelector('.commit-list')`), true);
      await click('[data-act="toggle-commits"]'); assert.equal(await js(`!!document.querySelector('.commit-list')`), false);
      await click('[data-act="update"]'); assert.equal(called('update')?.[1], 'sample');
      await click('[data-auto-id]'); assert.equal(called('setAutoUpdate')?.[1], 'sample');
      await click('[data-act="launch"]'); assert.equal(called('launch')?.[1], 'sample');
    });
    await check('context menu and ellipsis dispatch cleanup, repair, pin and details', async () => {
      await click('.package-row', 'right');
      await waitFor(`!!document.querySelector('.package-context')`, 'context menu');
      await click('.package-context [data-act="cleanup"]'); assert.equal(called('cleanup')?.[1], 'sample');
      await click('.drag-handle');
      await waitFor(`!!document.querySelector('.package-context')`, 'ellipsis menu');
      await click('.package-context [data-act="repair"]'); assert.equal(called('repair')?.[1], 'sample');
      await click('.drag-handle');
      await click('.package-context [data-act="rollback"]');
      await waitFor(`!!document.querySelector('#rollback-form')`, 'rollback form');
      assert.equal(await js(`document.querySelector('#rollback-form').textContent.includes('r25')`), true);
      await js(`document.querySelector('#rollback-form [name="revision"]').value='20'`);
      await click('#rollback-form [type="submit"]');
      assert.deepEqual(called('rollback')?.slice(1), ['sample', '20']);
      await click('[data-page="packages"]');
      await click('.drag-handle');
      await click('.package-context [data-act="pin-package"]'); assert.equal(called('pinPackage')?.[1], 'sample');
      await click('.drag-handle');
      await click('.package-context [data-act="edit-package"]');
      await waitFor(`!!document.querySelector('#editor')`, 'menu details');
      await click('#editor [data-act="close"]');
      assert.equal(await js(`!!document.querySelector('#editor')`), false);
    });
    await check('pull dialog supports preset selection, regions and custom submission', async () => {
      await click('[data-act="pull"]');
      await waitFor(`!!document.querySelector('#pull-form')`, 'pull form');
      assert.equal(await js(`!!document.querySelector('.preset-pick input[type=checkbox]')`), true);
      assert.equal(await js(`!!document.querySelector('#pull-region')`), true);
      await click('[data-act="select-visible"]');
      await js(`pullCheckoutMode = 'quick'; render()`);
      await js(`document.querySelector('[name="folder"]').value = 'D:\\\\NewPackage';`);
      assert.equal(await js(`document.querySelector('[name="checkoutMode"]').value`), 'quick');
      await click('#pull-form [type="submit"]');
      assert.equal(called('checkoutPresets')?.at(-1), 'quick');
      assert.equal(called('checkoutPresets')?.[1].length, 2);
      await js(`localStorage.clear(); page = 'packages'; render()`);
      await click('[data-act="pull"]'); await click('[data-mode="custom"]');
      assert.equal(await js(`!!document.querySelector('#pull-form [name="category"],#pull-form [name="executable"]')`), false);
      await js(`for (const [name,value] of Object.entries({name:'自定义',url:'https://svn.example.test/custom'})) { const input = document.querySelector('#pull-form [name="'+name+'"]'); input.value = value; input.dispatchEvent(new Event('input',{bubbles:true})); }`);
      await click('#pull-form [data-act="choose-folder"]');
      await js(`render()`);
      assert.equal(await js(`document.querySelector('#pull-form [name="name"]').value`), '自定义');
      assert.equal(await js(`document.querySelector('#pull-form [name="url"]').value`), 'https://svn.example.test/custom');
      await click('#pull-form [type="submit"]'); assert.equal(called('checkoutCustom')?.[1].name, '自定义');
      await click('[data-page="packages"]');
      await click('[data-act="pull"]'); await click('[data-mode="custom"]');
      assert.equal(await js(`document.querySelector('#pull-form [name="name"]').value`), '');
      assert.equal(await js(`document.querySelector('#pull-form [name="folder"]').value`), '');
      await click('#pull-form [data-act="close"]');
    });
    await check('pull dialog supports regions, selection and a parent folder', async () => {
      await js(`page = 'packages'; pullRegion = 'all'; pullSearch = ''; pullCheckoutMode = 'stable'; selectedPresets.clear(); render()`);
      await click('[data-act="pull"]');
      await waitFor(`!!document.querySelector('#pull-form')`, 'pull form');
      assert.equal(await js(`document.querySelectorAll('.preset-pick input').length`), 2);
      await js(`(() => { const input = document.querySelector('#pull-form [name="folder"]'); input.focus(); input.value = 'D:\\\\Typing'; input.setSelectionRange(4, 8); input.dispatchEvent(new Event('input', { bubbles: true })); render(); })()`);
      assert.equal(await js(`document.activeElement === document.querySelector('#pull-form [name="folder"]')`), true, 'pull folder keeps focus after state refresh');
      assert.equal(await js(`document.querySelector('#pull-form [name="folder"]').value`), 'D:\\Typing', 'pull folder keeps typed text after state refresh');
      assert.deepEqual(await js(`(() => { const input = document.querySelector('#pull-form [name="folder"]'); return [input.selectionStart, input.selectionEnd]; })()`), [4, 8], 'pull folder keeps the selected text range after state refresh');
      await js(`(() => { const select = document.querySelector('#pull-region'); select.value = 'overseas'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      assert.equal(await js(`document.querySelectorAll('.preset-pick input').length`), 1);
      assert.equal(await js(`document.querySelector('.preset-pick input').dataset.presetSelect`), 'overseas-preset');
      await js(`(() => { const select = document.querySelector('#pull-region'); select.value = 'cn'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await click('[data-act="clear-selection"]');
      await click('[data-act="select-visible"]');
      await click('#pull-form [data-act="choose-folder"]');
      assert.equal(await js(`document.querySelector('#pull-form [name="folder"]').value`), 'D:\\Resources\\Chosen');
      assert.equal(await js(`document.querySelector('#pull-folder-preview').textContent`), '拉取位置：D:\\Resources\\Chosen\\Dist\\Dev');
      await js(`(() => { const input = document.querySelector('[name="folder"]'); input.value = 'D:\\\\Parent'; input.dispatchEvent(new Event('input', { bubbles: true })); render(); })()`);
      assert.equal(await js(`document.querySelector('#pull-form [name="folder"]').value`), 'D:\\Parent');
      assert.equal(await js(`document.querySelector('#selected-count').textContent`), '1');
      assert.equal(await js(`document.querySelector('#pull-folder-preview').textContent`), '拉取位置：D:\\Parent\\Dist\\Dev');
      await js(`(() => { const input = document.querySelector('[name="folder"]'); input.value = 'D:\\\\Parent\\\\Dist'; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      assert.equal(await js(`document.querySelector('#pull-form [name="folder"]').value`), 'D:\\Parent\\Dist');
      assert.equal(await js(`document.querySelector('#pull-folder-preview').textContent`), '拉取位置：D:\\Parent\\Dist\\Dev');
      await js(`(() => { const input = document.querySelector('[name="folder"]'); input.value = 'D:\\\\Parent\\\\Dist\\\\Dev'; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      assert.equal(await js(`document.querySelector('#pull-folder-preview').textContent`), '拉取位置：D:\\Parent\\Dist\\Dev');
      await click('#pull-form [type="submit"]');
      assert.equal(called('checkoutPresets')?.[1].length, 1);
      assert.equal(called('checkoutPresets')?.[2], 'D:\\Parent\\Dist\\Dev');
    });
    await check('overseas packages remain identifiable and completed downloads remain visible', async () => {
      try {
        await js(`(() => {
          state.packages.push({ id: 'overseas-game', name: '发布 Shipping', category: '发布', region: 'overseas', checkedOut: true, folder: 'E:\\\\Global\\\\Dist\\\\Shipping', executable: 'WindowsNoEditor\\\\Strinova.exe', pullMode: 'quick', metadata: {} });
          category = '全部'; pullFilter = 'all'; packageFilter = 'all'; search = ''; page = 'packages'; render();
        })()`);
        assert.equal(await js(`document.querySelector('[data-package-id="overseas-game"] .package-region')?.textContent`), '海外服');
        await js(`(() => { state.jobs = [{ id: 'overseas-game', action: 'checkout', state: 'queued', priority: 0 }]; page = 'transfers'; downloadTab = 'current'; render(); })()`);
        assert.equal(await js(`document.querySelector('[data-queue-id="overseas-game"] .package-region')?.textContent`), '海外服');
        assert.equal(await js(`document.querySelector('[data-queue-id="overseas-game"] [data-act="queue-prioritize"]').textContent`), '优先处理');
        await js(`(() => { state.transfers = [{ id: 'finished-overseas', packageId: 'overseas-game', packageName: '发布 Shipping', action: 'checkout', mode: 'quick', state: 'done', finishedAt: '2026-12-14T02:45:18Z', message: '已同步', events: [] }]; state.jobs = []; render(); })()`);
        assert.equal(await js(`!!document.querySelector('.recent-transfers')`), false);
        await js(`downloadTab = 'history'; render();`);
        assert.equal(await js(`document.querySelector('.history-summary .package-region')?.textContent`), '海外服');
      } finally {
        await js(`state.packages = state.packages.filter(item => item.id !== 'overseas-game'); state.transfers = []; state.jobs = []; page = 'packages'; render()`);
      }
    });
    await check('scan results preserve explicit mode and import', async () => {
      await click('[data-act="manage-packages"]'); await click('[data-act="scan"]');
      await waitFor(`!!document.querySelector('[data-scan-mode]')`, 'scan results');
      assert.equal(await js(`document.querySelector('[data-scan-mode]').value`), 'unknown');
      await click('[data-act="import-scan"]'); assert.equal(called('importScan')?.[1][0].folder, 'D:\\Found');
    });
    await check('account editor works and operation log navigation is removed', async () => {
      await click('[data-page="settings"]'); await click('[data-settings-tab="accounts"]');
      await click('[data-act="edit-account"]');
      await waitFor(`document.querySelector('#field-password')?.value === 'test-password'`, 'account editor');
      await click('[data-act="toggle-password"]'); assert.equal(await js(`document.querySelector('#field-password').type`), 'text');
      await click('#editor [data-act="close"]');
      assert.equal(await js(`!!document.querySelector('[data-page="logs"]')`), false);
    });
    await check('resources are separate from game cards and have no local import', async () => {
      assert.equal(await js(`document.querySelectorAll('.package-row').length`), 1);
      await click('[data-page="resources"]');
      assert.equal(await js(`document.querySelectorAll('.package-row').length`), 1);
      assert.equal(await js(`!!document.querySelector('[data-act="launch"],[data-act="multi-launch"]')`), false);
      assert.equal(await js(`!!document.querySelector('[data-act="update"]')`), false, 'unknown resource state does not imply an update');
      await js(`state.packages.find(item => item.id === 'resource').updateCheck = {state:'available'}; render();`);
      await click('[data-act="update"]'); assert.equal(called('update')?.[1], 'resource');
      assert.equal(await js(`!!document.querySelector('[data-act="resource-add"]')`), false);
    });
    await check('resource and package management keep their rows and presets separate', async () => {
      await js(`resourceManagement.expanded = false; presetsExpanded = false;`);
      await click('[data-page="resources"]');
      assert.equal(await js(`!!document.querySelector('[data-act="resource-scan"]')`), false);
      await click('[data-act="manage-resources"]');
      assert.equal(await js(`settingsTab`), 'resources');
      await click('[data-act="refresh-updates"]');
      assert.equal(called('checkPackageUpdates')?.[1], 'resource');
      await click('#all-auto-update');
      assert.equal(called('setAllAutoUpdate')?.[2], 'resource');
      assert.equal(await js(`document.querySelectorAll('.manage-row').length`), 1);
      assert.equal(await js(`!!document.querySelector('[data-act="edit-package"][data-id="sample"]')`), false);
      await click('[data-act="toggle-presets"]');
      assert.equal(await js(`document.querySelectorAll('[data-act="pull-preset"]').length`), 1);
      assert.equal(await js(`document.querySelector('[data-act="pull-preset"]').dataset.id`), 'resource-preset');
      await click('[data-act="pull-preset"]');
      assert.equal(await js(`modal.resource`), true);
      await js(`modal = null; render();`);
      await click('[data-settings-tab="packages"]');
      assert.equal(await js(`document.querySelector('[data-act="toggle-presets"]').getAttribute('aria-expanded')`), 'false');
      assert.equal(await js(`!!document.querySelector('[data-act="edit-package"][data-id="resource"]')`), false);
      assert.equal(await js(`!!document.querySelector('[data-act="resource-pull"],[data-act="resource-scan"]')`), false);
      await click('[data-act="toggle-presets"]');
      assert.equal(await js(`!!document.querySelector('[data-act="pull-preset"][data-id="resource-preset"]')`), false);
      assert.equal(await js(`!!document.querySelector('[data-act="pull-preset"][data-id="preset"]')`), true);
      await click('[data-settings-tab="resources"]');
      assert.equal(await js(`document.querySelector('[data-act="toggle-presets"]').getAttribute('aria-expanded')`), 'true');
      if (process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR) {
        await js(`document.querySelector('.toast')?.remove(); new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
        fs.writeFileSync(path.join(process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR, 'resource-management.png'), (await win.webContents.capturePage()).toPNG());
      }
    });
    await check('resource pull uses complete SVN and keeps presets in settings only', async () => {
      await click('[data-page="resources"]');
      assert.equal(await js(`!!document.querySelector('.resource-presets')`), false);
      await click('[data-act="resource-pull"]');
      assert.equal(await js(`!!document.querySelector('[name="executable"]')`), false);
      assert.equal(await js(`document.querySelectorAll('.preset-pick input').length`), 1);
      assert.equal(await js(`document.querySelector('.preset-pick input').dataset.presetSelect`), 'resource-preset');
      await click('[data-act="select-visible"]');
      await click('#pull-form [data-act="choose-folder"]');
      assert.equal(await js(`document.querySelector('#pull-form [name="folder"]').value`), 'D:\\Resources\\Chosen');
      assert.match(await js(`document.querySelector('#pull-folder-preview').textContent`), /CN/);
      await js(`render()`);
      assert.equal(await js(`document.querySelector('#pull-form [name="folder"]').value`), 'D:\\Resources\\Chosen');
      await click('#pull-form [type="submit"]');
      assert.equal(called('checkoutPresets')?.[1][0], 'resource-preset');
      assert.equal(called('checkoutPresets')?.[2], 'D:\\Resources\\Chosen');
      assert.equal(called('checkoutPresets')?.[3], 'stable');
      await click('[data-page="resources"]'); await click('[data-act="resource-pull"]'); await click('[data-mode="custom"]');
      assert.equal(await js(`!!document.querySelector('#pull-form [name="url"]')`), true);
      await click('#pull-form [data-act="choose-folder"]');
      await click('[data-mode="preset"]'); await click('[data-mode="custom"]');
      assert.equal(await js(`document.querySelector('#pull-form [name="folder"]').value`), 'D:\\Resources\\Chosen');
      await js(`for (const [name,value] of Object.entries({name:'配置表',resourceType:'config',url:'https://svn.example.test/config'})) document.querySelector('[name="'+name+'"]').value = value;`);
      await click('#pull-form [type="submit"]');
      assert.equal(called('checkoutCustom')?.[1].kind, 'resource');
      assert.equal(called('checkoutCustom')?.[1].folder, 'D:\\Resources\\Chosen');
      assert.equal(called('checkoutCustom')?.[2], 'stable');
    });
    await check('card progress bars are hidden and the download page owns progress and cancellation', async () => {
      await js(`state.jobs = [{id:'sample',action:'update',message:'正在传输文件',processed:20,total:50}]; state.transfers = [{id:'active',packageId:'sample',action:'update',state:'running',processed:20,total:50,speed:10485760}]; render();`);
      assert.equal(await js(`!!document.querySelector('.card-task')`), false, 'package cards must not show a task bar');
      assert.equal(await js(`document.querySelector('.package-state.downloading')?.dataset.act`), 'view-downloads');
      assert.equal(await js(`document.querySelector('.package-row').classList.contains('updating')`), true, 'updating highlight is kept');
      const activeFooter = await js(`(() => { const e = document.querySelector('.package-row.updating .package-commit-footer'); if (!e) return null; const c = getComputedStyle(e); return { background: c.backgroundColor, marginLeft: c.marginLeft, width: e.getBoundingClientRect().width, cardWidth: e.closest('.package-row').getBoundingClientRect().width }; })()`);
      assert.ok(activeFooter, 'the highlighted card keeps its commit footer');
      assert.equal(activeFooter.background, 'rgba(0, 0, 0, 0)', 'the footer must not be a detached opaque white panel');
      assert.equal(activeFooter.marginLeft, '0px', 'the footer must be flush with the highlighted card');
      assert.ok(Math.abs(activeFooter.width - activeFooter.cardWidth) <= 2, 'the footer spans the full card width');
      await click('.package-state.downloading');
      assert.equal(await js(`page`), 'transfers', 'status badge opens the download page');
      assert.equal(await js(`document.querySelector('.current-task [role="progressbar"]').getAttribute('aria-valuenow')`), '40');
      assert.equal(await js(`document.querySelector('.current-task .package-region')?.textContent`), '国服');
      assert.ok(await js(`Math.abs(document.querySelector('.current-task').getBoundingClientRect().width - document.querySelector('.history-list').getBoundingClientRect().width) <= 2`), 'progress card should fill the available width');
      await click('.current-task [data-act="cancel"]');
      assert.equal(called('cancel')?.[1], 'sample');
      if (process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR) {
        await js(`document.querySelector('.toast')?.remove(); page='packages'; render(); new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
        fs.writeFileSync(path.join(process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR, 'package-updating.png'), (await win.webContents.capturePage()).toPNG());
        await js(`state.jobs[0].id='resource'; state.transfers[0].packageId='resource'; page='resources'; render();`);
        await js(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
        fs.writeFileSync(path.join(process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR, 'resources.png'), (await win.webContents.capturePage()).toPNG());
        win.setSize(980, 760);
        await delay(100);
        await js(`state.settings.theme='dark'; render(); new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
        assert.equal(await js(`document.body.scrollWidth > innerWidth || document.querySelector('.main').scrollWidth > document.querySelector('.main').clientWidth`), false, 'narrow layout fits');
        fs.writeFileSync(path.join(process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR, 'resources-narrow-dark.png'), (await win.webContents.capturePage()).toPNG());
        win.setSize(1400, 1000);
        await js(`state.settings.theme='light'; render();`);
      }
      await js(`state.jobs=[]; state.transfers=[]; render();`);
    });
    await check('workspace fits small, medium and large desktop sizes', async () => {
      await js(`state.jobs=[{id:'sample',action:'update',message:'正在传输文件',processed:20,total:50}]; state.transfers=[{id:'active',packageId:'sample',action:'update',state:'running',processed:20,total:50,speed:10485760}]; page='packages'; render();`);
      const shots = process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR;
      if (shots) fs.mkdirSync(shots, { recursive: true });
      for (const [width, height, label] of [[1024, 700, 'small'], [1366, 768, 'medium'], [1920, 1080, 'large']]) {
        win.setSize(width, height);
        await delay(150);
        const metrics = await js(`({ body: document.body.scrollWidth > innerWidth, main: document.querySelector('.main').scrollWidth > document.querySelector('.main').clientWidth, sidebar: document.querySelector('.sidebar').scrollWidth > document.querySelector('.sidebar').clientWidth, nav: [...document.querySelectorAll('.nav')].some(entry => entry.scrollWidth > entry.clientWidth), state: !!document.querySelector('.package-state.downloading'), taskBar: !!document.querySelector('.card-task'), highlighted: document.querySelector('.package-row').classList.contains('updating') })`);
        assert.equal(metrics.body, false, label + ': body overflow');
        assert.equal(metrics.main, false, label + ': main overflow');
        assert.equal(metrics.sidebar, false, label + ': sidebar overflow');
        assert.equal(metrics.nav, false, label + ': sidebar label wraps');
        assert.equal(metrics.state, true, label + ': updating status missing');
        assert.equal(metrics.taskBar, false, label + ': card task bar must stay hidden');
        assert.equal(metrics.highlighted, true, label + ': updating card is not highlighted');
        if (shots) fs.writeFileSync(path.join(shots, 'packages-' + label + '.png'), (await win.webContents.capturePage()).toPNG());
      }
      win.setSize(1400, 1000);
      await js(`state.jobs=[]; state.transfers=[]; render();`);
    });
    await check('download page lists queued work in priority order and promotes a selection', async () => {
      await js(`page='transfers'; downloadTab='current'; selectedQueue.clear(); state.jobs=[{id:'sample',action:'update',state:'queued',message:'等待下载位置',processed:0,priority:2}]; state.packages[0].updateCheck={state:'available'}; state.packages.push({id:'sample-quick',name:'快速测试包',folder:'D:\\Packages\\Quick',checkedOut:true,pullMode:'quick',updateCheck:{state:'queued'}}); state.packages[1].updateCheck={state:'available'}; state.transfers=[]; render();`);
      assert.equal(await js(`document.querySelectorAll('.queued-task').length`), 2, 'queued jobs and pending updates are both listed');
      await js(`document.querySelector('.shell').style.width = '1400px'`);
      const initialWidth = await js(`document.querySelector('.queued-task').getBoundingClientRect().width`);
      await js(`document.querySelector('.shell').style.width = '1000px'`);
      const narrowWidth = await js(`document.querySelector('.queued-task').getBoundingClientRect().width`);
      await js(`document.querySelector('.shell').style.width = ''`);
      assert.ok(initialWidth > narrowWidth + 200, `queued cards grow with the window: ${initialWidth} -> ${narrowWidth}`);
      assert.deepEqual(await js(`[...document.querySelectorAll('.queued-task strong')].map(e=>e.textContent)`), ['测试包', '快速测试包'], 'already queued work precedes pending updates');
      assert.equal(await js(`!!document.querySelector('[data-queue-id="resource"]')`), false, 'resource does not join the download queue');
      assert.deepEqual(await js(`[...document.querySelectorAll('.queued-task .queue-tier')].map(e=>e.textContent)`), ['稳定包', '快速包']);
      assert.equal(await js(`document.querySelector('.queued-task:last-child .queued-task-state').textContent`), '等待更新');
      assert.equal(await js(`document.querySelectorAll('.queued-task [data-act="cancel"]').length`), 1, 'only real queue entries can be canceled');
      await click('.queued-task[data-queue-id="sample-quick"] [data-queue-select]');
      assert.equal(await js(`selectedQueue.size`), 1, 'checkbox selection updates state');
      assert.equal(await js(`document.querySelector('[data-act="queue-prioritize-selected"]').disabled`), false, 'bulk button becomes enabled');
      assert.equal(await js(`typeof window.packageApp.prioritizeQueue`), 'function', 'preload exposes prioritizeQueue');
      assert.equal(await js(`document.querySelector('#queue-selected-count').textContent`), '已选 1 项');
      const updateCalls = calls.filter((entry) => entry[0] === 'update').length;
      await click('[data-act="queue-prioritize-selected"]');
      assert.equal(calls.filter((entry) => entry[0] === 'update').length, updateCalls, 'the backend starts a pending update when promoting it');
      assert.deepEqual(called('prioritizeQueue')?.[1], ['sample-quick']);
      assert.equal(await js(`selectedQueue.size`), 0, 'selection clears after promoting');
      await js(`render();`);
      await click('.queued-task[data-queue-id="sample"] [data-act="queue-prioritize"]');
      assert.deepEqual(called('prioritizeQueue')?.[1], ['sample']);
      await click('[data-act="queue-select-all"]');
      assert.equal(await js(`document.querySelector('#queue-selected-count').textContent`), '已选 2 项');
      await js(`state.jobs=[{id:'sample',action:'update',state:'queued',priority:2},{id:'sample-quick',action:'update',state:'queued',priority:2}]; render();`);
      assert.equal(await js(`document.querySelectorAll('.queued-task [data-queue-drag][draggable="true"]').length`), 2);
      await js(`(() => { const source = document.querySelector('[data-queue-id="sample-quick"] [data-queue-drag]'); const target = document.querySelector('[data-queue-id="sample"]'); const dataTransfer = new DataTransfer(); source.dispatchEvent(new DragEvent('dragstart', { bubbles:true, cancelable:true, dataTransfer })); target.dispatchEvent(new DragEvent('dragover', { bubbles:true, cancelable:true, dataTransfer })); target.dispatchEvent(new DragEvent('drop', { bubbles:true, cancelable:true, dataTransfer, clientY:target.getBoundingClientRect().top })); })()`);
      await delay(80);
      assert.deepEqual(called('reorderQueue')?.slice(1), ['sample-quick', 'sample', false], 'dragging a waiting card must reorder the actual queue');
      await js(`state.jobs=[]; dismissedPendingQueue.clear(); state.packages[0].updateCheck={state:'available'}; state.packages.find(item=>item.id==='sample-quick').updateCheck={state:'available'}; render();`);
      assert.equal(await js(`document.querySelectorAll('.queued-task [data-queue-drag][draggable="true"]').length`), 2, 'pending updates are draggable before being queued');
      await js(`(() => { const source = document.querySelector('[data-queue-id="sample-quick"] [data-queue-drag]'); const target = document.querySelector('[data-queue-id="sample"]'); const dataTransfer = new DataTransfer(); source.dispatchEvent(new DragEvent('dragstart', { bubbles:true, cancelable:true, dataTransfer })); target.dispatchEvent(new DragEvent('drop', { bubbles:true, cancelable:true, dataTransfer, clientY:target.getBoundingClientRect().top })); })()`);
      await delay(80);
      assert.deepEqual(called('reorderQueue')?.slice(1), ['sample-quick', 'sample', false], 'dragging a pending update must reach the scheduler');
      await js(`page='packages'; selectedQueue.clear(); state.jobs=[]; state.packages[0].updateCheck=null; state.packages[1].updateCheck=null; render();`);
      assert.equal(await js(`document.querySelector('#sort-mode option[value="priority"]')?.textContent`), '按更新优先级');
      assert.deepEqual(await js(`[...document.querySelectorAll('.package-row .update-priority')].map(e=>e.textContent)`), ['优先级 1', '优先级 2']);
      const packageDrag = await js(`(() => { const source = document.querySelector('[data-package-id="sample-quick"] [data-drag-id]'); const target = document.querySelector('[data-package-id="sample"]'); const dataTransfer = new DataTransfer(); source.dispatchEvent(new DragEvent('dragstart', { bubbles:true, cancelable:true, dataTransfer })); const started = { queue: draggingQueue, package: draggingPackage, source: source.dataset.dragId, target: target.dataset.packageId }; target.dispatchEvent(new DragEvent('drop', { bubbles:true, cancelable:true, dataTransfer, clientY:target.getBoundingClientRect().top })); return started; })()`);
      await delay(80);
      assert.deepEqual(called('reorderPackage')?.slice(1), ['sample-quick', 'sample', false], 'package drag updates saved update priority: ' + JSON.stringify(packageDrag));
      assert.equal(await js(`document.querySelector('#sort-mode').value`), 'priority');
      await js(`state.packages.pop(); render();`);
    });
    await check('coordinate tool converts batches and copies the visible GM commands', async () => {
      await click('[data-page="tools"]');
      assert.equal(await js(`document.querySelectorAll('.tool-card').length`), 1, 'only coordinate conversion is offered');
      await click('[data-act="coordinate-open"]');
      await js(`(() => { const input = document.querySelector('#coordinate-input'); input.value = 'X=211 Y=111 Z=1234x=123 y=211 z=131\\ninvalid\\n3\\t4\\t5'; input.dispatchEvent(new Event('input', { bubbles:true })); })()`);
      assert.equal(await js(`document.querySelector('#coordinate-count').textContent`), '4 组');
      assert.match(await js(`document.querySelector('.coordinate-result.invalid').textContent`), /第 2 行/);
      assert.equal(await js(`document.activeElement.id`), 'coordinate-input', 'typing keeps input focus');
      assert.deepEqual(await js(`[...document.querySelectorAll('.coordinate-command code')].map(node => node.textContent)`), [
        'svrcmd SetMyLocation "211,111,1234"', 'svrcmd SetMyLocation "123,211,131"', 'svrcmd SetMyLocation "3,4,5"',
      ]);
      await click('[data-act="coordinate-copy"][data-index="1"]');
      assert.equal(await js(`window.__copied.at(-1)`), 'svrcmd SetMyLocation "123,211,131"');
      await click('[data-act="coordinate-copy"][data-index="0"] code');
      assert.equal(await js(`window.__copied.at(-1)`), 'svrcmd SetMyLocation "211,111,1234"', 'clicking command text copies the card');
      await click('[data-act="coordinate-copy-all"]');
      assert.equal(await js(`window.__copied.at(-1)`), [
        'svrcmd SetMyLocation "211,111,1234"', 'svrcmd SetMyLocation "123,211,131"', 'svrcmd SetMyLocation "3,4,5"',
      ].join('\n'));
      if (process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR) {
        assert.equal(await js(`document.querySelector('.page-tools .coordinate-result') !== null`), true);
        await js(`document.querySelector('.toast')?.remove(); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        fs.writeFileSync(path.join(process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR, 'coordinate.png'), (await win.webContents.capturePage()).toPNG());
      }
      await click('[data-act="coordinate-clear"]');
      assert.equal(await js(`document.querySelector('#coordinate-count').textContent`), '0 组');
      await click('[data-act="coordinate-back"]');
      assert.equal(await js(`document.querySelectorAll('.tool-card').length`), 1);
    });
    await check('invalid coordinate row shows editable error cards and jump to first', async () => {
      await click('[data-page="tools"]');
      await click('[data-act="coordinate-open"]');
      await js(`(() => { const input = document.querySelector('#coordinate-input'); input.value = 'x=111 Y=23 Z=13 DAa'; input.dispatchEvent(new Event('input', { bubbles:true })); })()`);
      assert.equal(await js(`document.querySelector('#coordinate-count').textContent`), '1 组');
      assert.match(await js(`document.querySelector('#coordinate-errors').textContent`), /1 组需修改/);
      assert.equal(await js(`document.querySelector('[data-act="coordinate-copy-all"]').hasAttribute('disabled')`), true);
      assert.equal(await js(`document.querySelectorAll('.coordinate-result.invalid').length`), 1);
      assert.equal(await js(`document.querySelector('.coordinate-row-input').value`), 'x=111 Y=23 Z=13 DAa');
      assert.match(await js(`document.querySelector('.coordinate-command.pending').textContent`), /修正左侧坐标后自动生成指令/);
      if (process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR) {
        await js(`document.querySelector('.toast')?.remove(); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        fs.writeFileSync(path.join(process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR, 'coordinate-invalid.png'), (await win.webContents.capturePage()).toPNG());
      }
      await click('[data-act="coordinate-first-error"]');
      assert.equal(await js(`document.activeElement.classList.contains('coordinate-row-input')`), true);
      await js(`(() => { const editor = document.querySelector('.coordinate-row-input'); editor.value = 'x=111 Y=23 Z=13'; editor.dispatchEvent(new Event('input', { bubbles:true })); })()`);
      assert.equal(await js(`document.querySelector('#coordinate-errors').textContent`), '');
      assert.equal(await js(`document.querySelector('#coordinate-count').textContent`), '1 组');
      assert.equal(await js(`document.querySelector('.coordinate-command code').textContent`), 'svrcmd SetMyLocation "111,23,13"');
      assert.equal(await js(`document.querySelector('[data-act="coordinate-copy-all"]').hasAttribute('disabled')`), false);
    });
    await check('private server cards configure resources and call their own actions', async () => {
      await js(`state.packages.push({id:'outer',kind:'resource',resourceType:'other',name:'主干 外围服',category:'主干',region:'cn',checkedOut:true,folder:'D:\\\\Outer'}, {id:'battle',kind:'resource',resourceType:'server',name:'主干 战斗服',category:'主干',region:'cn',checkedOut:true,folder:'D:\\\\Battle'}); state.privateProfiles={'主干':{outerId:'outer',battleId:'battle'}}; render();`);
      await click('[data-page="private"]');
      assert.equal(await js(`document.querySelectorAll('.private-card').length`), 3);
      assert.equal(await js(`document.querySelector('.private-card [data-act="private-start"]').hasAttribute('disabled')`), false);
      await click('.private-card [data-act="private-configure"]');
      assert.equal(await js(`document.querySelector('#private-form [name="outerId"]').value`), 'outer');
      await click('#private-form [type="submit"]');
      assert.deepEqual(called('savePrivateProfile')?.slice(1), ['主干', { outerId: 'outer', battleId: 'battle' }]);
      await click('.private-card [data-act="private-check"]');
      assert.equal(called('checkPrivate')?.[1], '主干');
      await click('.private-card [data-act="private-update"]');
      assert.equal(called('updatePrivate')?.[1], '主干');
      await js(`window.confirm=()=>true; true`);
      await click('.private-card [data-act="private-start"]');
      assert.equal(called('startPrivate')?.[1], '主干');
      await click('.private-card [data-act="private-expand"]');
      assert.match(await js(`document.querySelector('.private-detail-body').textContent`), /127\.0\.0\.1::20013/);
      if (process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR) fs.writeFileSync(path.join(process.env.PACKAGE_ACTIONS_SCREENSHOT_DIR, 'private.png'), (await win.webContents.capturePage()).toPNG());
      await js(`state.privateRuntime={environment:'主干',starting:false,running:false,portOpen:false,error:'start.bat 退出码 1'}; render();`);
      assert.match(await js(`document.querySelector('.private-card .private-status').textContent`), /启动失败/);
      assert.match(await js(`document.querySelector('.private-card .private-error').textContent`), /退出码 1/);
    });
    await check('program update is discovered on startup and can be downloaded', async () => {
      fixture.otaUrl = 'https://updates.example.test/manifest.json';
      fixture.appVersion = '0.2.6';
      fixture.portableUpdate = false;
      fixture.otaHost = { enabled: false, status: 'stopped', error: '' };
      await win.webContents.reload();
      await js(`window.__errors = [];`);
      await waitFor(`!!document.querySelector('.app-update-card [data-act="ota-download"]')`, 'startup update card');
      assert.equal(await js(`document.querySelector('.app-header-version').textContent`), 'v0.2.6');
      assert.equal(await js(`document.querySelector('.app-update-trigger').classList.contains('available')`), true);
      assert.match(await js(`document.querySelector('.app-update-card').textContent`), /0\.2\.7/);
      assert.equal(await js(`getComputedStyle(document.querySelector('.app-update-card')).position`), 'fixed');
      await click('[data-act="ota-later"]');
      assert.equal(await js(`!!document.querySelector('.app-update-card')`), false);
      await click('[data-act="ota-toggle"]');
      assert.equal(await js(`!!document.querySelector('.app-update-card [data-act="ota-download"]')`), true);
      await click('.app-update-card [data-act="ota-download"]');
      await waitFor(`!!document.querySelector('.app-update-card [data-act="ota-show-download"]')`, 'downloaded update action');
      assert.match(await js(`document.querySelector('.app-update-card').textContent`), /目录版无法原位更新/);
      await click('.app-update-card [data-act="ota-show-download"]');
      assert.equal(called('showDownloadedUpdate')?.[1], 'D:\\Updates\\PackageLauncher-0.2.7.exe');
      assert.equal(called('installUpdate'), undefined);
      await click('[data-page="settings"]');
      await click('[data-settings-tab="ota"]');
      assert.equal(await js(`!!document.querySelector('.ota-host-row')`), true);
      assert.equal(await js(`document.querySelector('[data-act="ota-host-publish"]').hasAttribute('disabled')`), true);
      await js(`state.portableUpdate=true; otaDownloaded='D:\\\\Updates\\\\PackageLauncher-0.2.7.exe'; render();`);
      await click('.app-update-card [data-act="ota-install"]');
      assert.equal(await js(`!!document.querySelector('.ota-restart-modal')`), true);
    });
    errors.push(...await js('window.__errors'));
  } catch (error) { errors.push(error.stack); }
  fs.writeFileSync(resultFile, JSON.stringify({ results, errors, perfBaseline }, null, 2));
  app.quit();
}

test('package actions respond to real Electron clicks without render errors', { timeout: 65000 }, async () => {
  const root = await fs.mkdtemp(path.join(__dirname, '.tmp-package-actions-'));
  try {
    const resultFile = path.join(root, 'result.json');
    const uiRoot = process.env.PACKAGE_ACTIONS_UI_ROOT || path.resolve(__dirname, '../ui');
    await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'package-actions-test', version: '1.0.0', main: 'main.cjs' }));
    await fs.writeFile(path.join(root, 'main.cjs'), `(${runActions})(${JSON.stringify(uiRoot)}, ${JSON.stringify(resultFile)});`);
    await fs.writeFile(path.join(root, 'preload.cjs'), `const {contextBridge,ipcRenderer} = require('electron'); const api = {}; let stateListener; for (const method of ['load','scanDrives','configSearchTables','configSearchQuery','getAccountPassword','multiLaunch','savePackage','saveSettings','prioritizeQueue','readTransferLog','rollback','reorderQueue','reorderPackage','openFolder','update','setAutoUpdate','setAllAutoUpdate','checkPackageUpdates','checkUpdate','downloadUpdate','showDownloadedUpdate','launch','cleanup','repair','pinPackage','checkoutPreset','checkoutPresets','checkoutCustom','chooseFolder','chooseLauncherFile','chooseOfficialGameFile','readLauncherConfig','saveLauncher','scanLocal','scanResources','importScan','importScannedResources','savePrivateProfile','privateStatus','checkPrivate','updatePrivate','startPrivate','openPrivateLogs','openPrivatePipeline','cancel']) api[method] = (...args) => ipcRenderer.invoke('fixture',method,...args); api.onChange = callback => { stateListener=callback; ipcRenderer.send('fixture:subscribed'); }; ipcRenderer.on('fixture:change',(_,value)=>stateListener?.(value)); for (const name of ['onUpdateProgress','onScanProgress']) api[name] = () => {}; api.windowControls = {}; contextBridge.exposeInMainWorld('packageApp',api);`);
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    await promisify(execFile)(require('electron'), ['--no-sandbox', root], { env, windowsHide: true, timeout: 60000 });
    const result = JSON.parse(await fs.readFile(resultFile, 'utf8'));
    console.log('Performance baseline:', JSON.stringify(result.perfBaseline));
    assert.equal(result.results.length, 28, JSON.stringify(result));
    assert.deepEqual(result.results.filter(entry => !entry.ok), [], JSON.stringify(result, null, 2));
    assert.deepEqual(result.errors, [], JSON.stringify(result, null, 2));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
