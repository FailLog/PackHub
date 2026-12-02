const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const vm = require('node:vm');
const { listTables, searchTable } = require('../electron/config-search.cjs');

function zip(files) {
  const local = [], central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const label = Buffer.from(name);
    const data = Buffer.from(content);
    const compressed = zlib.deflateRawSync(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(8, 8);
    head.writeUInt32LE(compressed.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(label.length, 26);
    local.push(head, label, compressed);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(compressed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(label.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, label);
    offset += head.length + label.length + compressed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

function workbook(name) {
  const row = (number, cells) => `<row r="${number}">${cells}</row>`;
  const cell = (ref, value) => `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
  return zip({
    'xl/workbook.xml': '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="表1" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': `<sst><si><t>name</t></si><si><t>${name}</t></si></sst>`,
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${row(4, cell('B4', 'row_name') + cell('C4', 'id') + '<c r="D4" t="s"><v>0</v></c>' + cell('E4', 'remark'))}${row(5, cell('B5', '1') + '<c r="C5"><v>1001</v></c>' + '<c r="D5" t="s"><v>1</v></c>' + cell('E5', '可搜索备注'))}${row(6, cell('D6', '无效行'))}</sheetData></worksheet>`
  });
}

function gmWorkbook(command, description, parameter) {
  const row = (number, cells) => `<row r="${number}">${cells}</row>`;
  const cell = (ref, value) => `<c r="${ref}" t="inlineStr"><is><t>${value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</t></is></c>`;
  const values = ['row_name', 'id', 'name', 'variable_list', 'types', 'desc', 'is_server_gm'];
  return zip({
    'xl/workbook.xml': '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="表1" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${row(4, values.map((value, index) => cell(`${String.fromCharCode(66 + index)}4`, value)).join(''))}${row(5, [1, 1, command, parameter, '("Character")', description, 1].map((value, index) => cell(`${String.fromCharCode(66 + index)}5`, String(value))).join(''))}</sheetData></worksheet>`
  });
}

test('从资源目录动态发现 XLSM，并在文件更新后重新转换查询数据', async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'config-search-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const filename = path.join(folder, 'Item_道具.xlsm');
  await fs.writeFile(filename, workbook('旧名称'));
  await fs.writeFile(path.join(folder, 'GM_指令表.xlsm'), gmWorkbook('gm_add_item', '添加物品', '((ParamName="道具Id",ParamType="Item"))'));
  assert.deepEqual((await listTables(folder)).map((item) => item.id), ['GM_指令表.xlsm', 'Item_道具.xlsm']);
  const first = await searchTable(folder, 'Item_道具.xlsm', '备注');
  assert.equal(first.count, 1);
  assert.equal(first.items[0].name, '旧名称');
  assert.equal(first.items[0].id, 1001);
  await fs.writeFile(filename, workbook('更新后的名称'));
  const next = await searchTable(folder, 'Item_道具.xlsm', '更新后的名称');
  assert.equal(next.count, 1);
  assert.equal(next.items[0].name, '更新后的名称');
  assert.equal((await searchTable(folder, 'Item_道具.xlsm', '旧名称')).count, 0);
  await assert.rejects(searchTable(folder, '../other.xlsm'), /找不到所选配置表/);
});

test('GM command parameters and reference note follow the current workbook', async (t) => {
  const folder = await fs.mkdtemp(path.join(__dirname, '.tmp-gm-search-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const filename = path.join(folder, 'GM_指令表.xlsm');
  await fs.writeFile(filename, gmWorkbook('GiveWeapon', '更换武器', '((ParamName="武器Id",ParamType="DefaultWeapon"))'));
  const initial = await searchTable(folder, 'GM_指令表.xlsm', '武器Id');
  assert.equal(initial.count, 1);
  assert.equal(initial.idField, 'name');
  assert.equal(initial.items[0].参数, '武器Id(DefaultWeapon)');
  assert.match(initial.items[0].备注, /武器 ID/);
  assert.equal(initial.items[0].desc, '更换武器');
  assert.equal(initial.items[0].name, 'GiveWeapon');
  await fs.writeFile(filename, gmWorkbook('NewCommand', '新指令', '((ParamName="新参数",ParamType="Integer"))'));
  const updated = await searchTable(folder, 'GM_指令表.xlsm', '新参数');
  assert.equal(updated.count, 1);
  assert.equal(updated.items[0].name, 'NewCommand');
  assert.equal(updated.items[0].参数, '新参数(Integer)');
  assert.equal(updated.items[0].备注, undefined);
  assert.equal((await searchTable(folder, 'GM_指令表.xlsm', 'GiveWeapon')).count, 0);
});

test('only lists the GM command table and referenced tables from the same config set', async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-table-list-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const config = path.join(folder, '主干配置表');
  const other = path.join(folder, '其他渠道');
  await fs.mkdir(config);
  await fs.mkdir(other);
  await fs.writeFile(path.join(config, 'GM_指令表.xlsm'), gmWorkbook('gm_add_item', '添加物品', '((ParamName="道具Id",ParamType="Item"))'));
  await fs.writeFile(path.join(config, 'Item_道具.xlsm'), workbook('测试道具'));
  await fs.writeFile(path.join(config, 'Activity_活动.xlsm'), workbook('无关活动'));
  await fs.writeFile(path.join(other, 'Item_道具.xlsm'), workbook('重复道具'));
  assert.deepEqual((await listTables(folder)).map((table) => table.id), ['主干配置表/GM_指令表.xlsm', '主干配置表/Item_道具.xlsm']);
});

test('GM search includes the user supplied coordinate command with its exact input form', async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-coordinate-search-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  await fs.writeFile(path.join(folder, 'GM_指令表.xlsm'), gmWorkbook('SvrCmd', '执行server指令', '((ParamName="Cmd",ParamType="String"))'));
  const result = await searchTable(folder, 'GM_指令表.xlsm', '坐标');
  assert.equal(result.count, 1);
  assert.equal(result.items[0].name, 'SetMyLocation');
  assert.equal(result.items[0].输入示例, 'svrcmd SetMyLocation "112,123,111"');
  assert.match(result.items[0].参数格式, /X,Y,Z/);
  assert.equal(result.items[0].来源, '用户提供');
  assert.equal((await searchTable(folder, 'GM_指令表.xlsm', 'svrcmd')).count, 2);
  assert.equal((await searchTable(folder, 'GM_指令表.xlsm', '112,123,111')).count, 1);
});

test('workbook SetMyLocation row keeps its description and gains the supplied input example', async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-coordinate-workbook-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  await fs.writeFile(path.join(folder, 'GM_指令表.xlsm'), gmWorkbook('SetMyLocation', '配置表中的传送说明', '((ParamName="Location",ParamType="String"))'));
  const result = await searchTable(folder, 'GM_指令表.xlsm', 'SetMyLocation');
  assert.equal(result.count, 1);
  assert.equal(result.items[0].desc, '配置表中的传送说明');
  assert.equal(result.items[0].输入示例, 'svrcmd SetMyLocation "112,123,111"');
});

test('GM card distinguishes a verified input example from an unverified server prefix', () => {
  const script = require('node:fs').readFileSync(path.join(__dirname, '../ui/search.js'), 'utf8');
  const render = (items) => vm.runInNewContext(`${script}\nconfigCards({ table: { name: 'GM_指令表' }, idField: 'name', items: ${JSON.stringify(items)} })`, {
    setInterval() {}, esc: (value) => String(value).replaceAll('"', '&quot;'), state: { packages: [] }
  });
  const supplied = render([{ name: 'SetMyLocation', desc: '传送到指定坐标', 参数格式: 'X,Y,Z', 输入示例: 'svrcmd SetMyLocation "112,123,111"', 来源: '用户提供' }]);
  assert.match(supplied, /gm-card/);
  assert.match(supplied, /客户端/);
  assert.match(supplied, /SetMyLocation/);
  assert.match(supplied, /data-config-copy="SetMyLocation"/);
  assert.match(supplied, /输入示例/);
  assert.match(supplied, /svrcmd SetMyLocation &quot;112,123,111&quot;/);
  assert.match(supplied, /用户提供/);
  const server = render([{ name: 'OtherServerCommand', desc: '测试', is_server_gm: 1 }]);
  assert.match(server, /前缀待核实/);
  assert.doesNotMatch(server, /svrcmd OtherServerCommand/);
});

test('search cards make the displayed ID and command directly copyable', () => {
  const script = require('node:fs').readFileSync(path.join(__dirname, '../ui/search.js'), 'utf8');
  const render = (result) => vm.runInNewContext(`${script}\nconfigCards(${JSON.stringify(result)})`, {
    setInterval() {}, esc: (value) => String(value).replaceAll('"', '&quot;'), state: { packages: [] }
  });
  const gm = render({ table: { name: 'GM_指令表' }, idField: 'name', nameField: 'desc', items: [{ id: 7, name: 'SetMyLocation', desc: '传送到指定坐标', 前缀: 'svrcmd', 输入示例: 'svrcmd SetMyLocation "112,123,111"', types: '("Character")', is_server_gm: 1 }] });
  assert.match(gm, /<button[^>]*data-config-copy="7"[^>]*>7<\/button>/);
  assert.match(gm, /<button[^>]*data-config-copy="svrcmd SetMyLocation"[^>]*>.*SetMyLocation.*<\/button>/);
  assert.match(gm, /data-config-copy="svrcmd SetMyLocation &quot;112,123,111&quot;"/);
  const item = render({ table: { name: 'Item_道具' }, idField: 'item_id', nameField: 'item_name', fields: ['item_id', 'item_name', 'quality'], items: [{ item_id: 1001, item_name: '测试道具', quality: '金色' }] });
  assert.match(item, /<button[^>]*data-config-copy="1001"[^>]*>1001<\/button>/);
  const categories = [
    ['Role_角色', 'role_id', 'role_name', { role_id: 101, role_name: '米雪儿', default_weapon1: 10101001, available: 0 }],
    ['RoleSkin_角色皮肤', 'role_skin_id', 'name_cn', { role_skin_id: 20101001, name_cn: '皮肤', role_id: 101 }],
    ['Weapon_武器', 'id', 'name', { id: 10000001, name: 'P-4', sub_type: 10000001 }],
    ['SECItem_搜打撤物品表', 'item_id', 'item_name', { item_id: 4000001, item_name: '警探', price_sell: 10233 }],
    ['Attribute_玩家属性', 'id', 'name', { id: 1, name: '昵称', enum_key: 'NICK', sync: 0 }]
  ];
  for (const [tableName, idField, nameField, record] of categories) {
    const html = render({ table: { name: tableName }, idField, nameField, fields: Object.keys(record), items: [record] });
    assert.match(html, new RegExp(`<button[^>]*class="config-copy config-id-copy"[^>]*data-config-copy="${record[idField]}"[^>]*>${record[idField]}<\\/button>`), `${tableName}: ID has a visible copy control`);
    for (const [field, value] of Object.entries(record)) {
      if (field === idField || field === nameField) continue;
      assert.match(html, new RegExp(`<span>${field}:<\\/span><button[^>]*data-config-copy="${value}"[^>]*>${value}<\\/button>`), `${tableName}: ${field} remains visible and copyable`);
    }
  }
});
