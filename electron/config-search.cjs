const fs = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const sax = require('sax');
const gmReferenceNotes = require('./gm-reference-notes.json');

const gmNoteIndex = new Map(gmReferenceNotes.map((item) => [JSON.stringify([item.name, item.desc, item.参数 || '']), item.备注]));
const gmExamples = gmReferenceNotes.filter((item) => item.来源 === '用户提供');

function parseGmParameters(value) {
  const text = String(value || '');
  const names = [...text.matchAll(/ParamName\s*=\s*"([^"]*)"/g)].map((match) => match[1].trim());
  const types = [...text.matchAll(/ParamType\s*=\s*"([^"]*)"/g)].map((match) => match[1].trim());
  return names.map((name, index) => types[index] ? `${name}(${types[index]})` : name).filter(Boolean).join('、');
}

function enrichGmTable(parsed, tableName) {
  if (!tableName.startsWith('GM_')) return parsed;
  const fields = [...parsed.fields];
  for (const field of ['参数', '备注', '参数格式', '输入示例', '前缀', '来源']) if (!fields.includes(field)) fields.push(field);
  const items = parsed.items.map((source) => {
    const item = { ...source };
    item.参数 = parseGmParameters(item.variable_list);
    const noteKey = JSON.stringify([item.name, item.desc || '', item.参数]);
    const note = gmNoteIndex.get(noteKey);
    if (note) item.备注 = note;
    const example = gmExamples.find((entry) => entry.name.toLowerCase() === String(item.name).toLowerCase());
    if (example) {
      for (const field of ['参数格式', '输入示例', '前缀']) item[field] = example[field];
      item.来源 = '配置表 + 用户示例';
      if (!item.备注) item.备注 = example.备注;
    }
    return item;
  });
  for (const example of gmExamples) {
    if (!items.some((item) => String(item.name).toLowerCase() === example.name.toLowerCase())) items.push({ ...example });
  }
  return { ...parsed, fields, items };
}

const cache = new Map();

function xml(text, handlers) {
  const parser = sax.parser(true, { trim: false });
  Object.assign(parser, handlers);
  parser.write(text).close();
}

function zipEntries(buffer) {
  const start = Math.max(0, buffer.length - 65557);
  let end = -1;
  for (let i = buffer.length - 22; i >= start; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('配置表不是有效的 XLSM 文件');
  const entries = new Map();
  let offset = buffer.readUInt32LE(end + 16);
  const count = buffer.readUInt16LE(end + 10);
  for (let i = 0; i < count; i++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('XLSM 目录损坏');
    const method = buffer.readUInt16LE(offset + 10);
    const size = buffer.readUInt32LE(offset + 20);
    const nameSize = buffer.readUInt16LE(offset + 28);
    const extraSize = buffer.readUInt16LE(offset + 30);
    const commentSize = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameSize);
    entries.set(name, { method, size, localOffset });
    offset += 46 + nameSize + extraSize + commentSize;
  }
  return entries;
}

function zipText(buffer, entries, name) {
  const entry = entries.get(name);
  if (!entry) throw new Error(`XLSM 缺少 ${name}`);
  if (entry.size > 80 * 1024 * 1024) throw new Error('配置表单个 XML 超过 80 MB');
  const p = entry.localOffset;
  if (buffer.readUInt32LE(p) !== 0x04034b50) throw new Error('XLSM 文件头损坏');
  const offset = p + 30 + buffer.readUInt16LE(p + 26) + buffer.readUInt16LE(p + 28);
  const data = buffer.subarray(offset, offset + entry.size);
  if (data.length !== entry.size) throw new Error('XLSM 文件内容不完整');
  const result = entry.method === 0 ? data : entry.method === 8 ? zlib.inflateRawSync(data, { maxOutputLength: 100 * 1024 * 1024 }) : null;
  if (!result) throw new Error('不支持此 XLSM 压缩格式');
  return result.toString('utf8');
}

function sheetPath(buffer, entries) {
  let activeTab = 0;
  const sheets = [];
  xml(zipText(buffer, entries, 'xl/workbook.xml'), { onopentag(node) {
    if (node.name === 'workbookView') activeTab = Number(node.attributes.activeTab) || 0;
    if (node.name === 'sheet') sheets.push(node.attributes['r:id']);
  } });
  const relation = sheets[activeTab] || sheets[0];
  if (!relation) throw new Error('配置表没有工作表');
  let target;
  xml(zipText(buffer, entries, 'xl/_rels/workbook.xml.rels'), { onopentag(node) {
    if (node.name === 'Relationship' && node.attributes.Id === relation) target = node.attributes.Target;
  } });
  if (!target) throw new Error('找不到配置表工作表');
  const resolved = path.posix.normalize(target.startsWith('/') ? target.slice(1) : path.posix.join('xl', target));
  if (!resolved.startsWith('xl/') || !entries.has(resolved)) throw new Error('配置表工作表路径无效');
  return resolved;
}

function sharedStrings(buffer, entries) {
  if (!entries.has('xl/sharedStrings.xml')) return [];
  const strings = [];
  let inItem = false, inText = false, value = '';
  xml(zipText(buffer, entries, 'xl/sharedStrings.xml'), {
    onopentag(node) { if (node.name === 'si') { inItem = true; value = ''; } if (node.name === 't' && inItem) inText = true; },
    ontext(text) { if (inText) value += text; },
    onclosetag(name) { if (name === 't') inText = false; if (name === 'si') { strings.push(value); inItem = false; } }
  });
  return strings;
}

function columnIndex(reference) {
  const letters = /^[A-Z]+/.exec(reference)?.[0] || '';
  let index = 0;
  for (const letter of letters) index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
}

function parseWorkbook(buffer) {
  const entries = zipEntries(buffer);
  const strings = sharedStrings(buffer, entries);
  const rows = [];
  let rowNumber = 0, cells = [], cell = null, textKind = '', textValue = '';
  xml(zipText(buffer, entries, sheetPath(buffer, entries)), {
    onopentag(node) {
      if (node.name === 'row') { rowNumber = Number(node.attributes.r); cells = []; }
      if (node.name === 'c') cell = { index: columnIndex(node.attributes.r || ''), type: node.attributes.t || '', value: '' };
      if (cell && ['v', 't'].includes(node.name)) { textKind = node.name; textValue = ''; }
    },
    ontext(text) { if (textKind) textValue += text; },
    onclosetag(name) {
      if (name === textKind && cell) { cell.value = name === 't' ? cell.value + textValue : textValue; textKind = ''; }
      if (name === 'c' && cell) {
        let value = cell.value;
        if (cell.type === 's') value = strings[Number(value)] ?? '';
        else if (cell.type === 'b') value = value === '1';
        else if (!['str', 'inlineStr', 'e'].includes(cell.type) && value !== '' && Number.isFinite(Number(value))) value = Number(value);
        if (cell.index >= 0) cells[cell.index] = value;
        cell = null;
      }
      if (name === 'row' && rowNumber >= 4) rows.push({ number: rowNumber, cells });
    }
  });
  const headers = rows.find((row) => row.number === 4)?.cells || [];
  if (!headers.length) throw new Error('配置表第 4 行缺少 VariableName 字段');
  const fields = [...new Set(headers.map((value) => String(value || '').trim()).filter(Boolean))];
  const items = rows.filter((row) => row.number >= 5 && String(row.cells[1] ?? '').trim()).map((row) => {
    const item = {};
    headers.forEach((field, index) => { if (field && row.cells[index] !== undefined && String(row.cells[index]).trim()) item[String(field).trim()] = row.cells[index]; });
    return item;
  });
  return { fields, items };
}

async function listTables(folder) {
  const base = path.resolve(folder);
  const candidates = [];
  async function visit(current) {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      if (entry.name === '.svn' || entry.name.startsWith('~$')) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await visit(full);
      else if (entry.isFile() && /\.xlsm$/i.test(entry.name)) candidates.push(full);
    }
  }
  await visit(base);
  const gm = candidates.filter((filename) => path.basename(filename).toLowerCase() === 'gm_指令表.xlsm')
    .sort((a, b) => path.relative(base, a).split(path.sep).length - path.relative(base, b).split(path.sep).length)[0];
  if (!gm) return [];
  let types = [];
  try {
    const rows = parseWorkbook(await fs.readFile(gm)).items;
    types = [...new Set(rows.flatMap((item) => [...String(item.variable_list || '').matchAll(/ParamType\s*=\s*"([^"]+)"/g)].map((match) => match[1])))];
  } catch { /* Keep the command table visible so its parse error can be shown in search. */ }
  const relevant = (filename) => types.some((type) => path.basename(filename).startsWith(`${type}_`));
  const files = await Promise.all(candidates.filter((filename) => path.dirname(filename) === path.dirname(gm) && (filename === gm || relevant(filename))).map(async (filename) => {
    const stat = await fs.stat(filename);
    return { id: path.relative(base, filename).replace(/\\/g, '/'), name: path.basename(filename, path.extname(filename)), size: stat.size, modified: stat.mtimeMs, changed: stat.ctimeMs };
  }));
  return files.sort((a, b) => Number(b.name.startsWith('GM_')) - Number(a.name.startsWith('GM_')) || a.name.localeCompare(b.name, 'zh-CN'));
}

async function searchTable(folder, tableId, term = '', page = 1, force = false) {
  const base = path.resolve(folder);
  const filename = path.resolve(base, String(tableId || ''));
  if (!filename.startsWith(base + path.sep) || !/\.xlsm$/i.test(filename)) throw new Error('找不到所选配置表');
  const realBase = await fs.realpath(base);
  const realFile = await fs.realpath(filename).catch(() => { throw new Error('找不到所选配置表'); });
  if (!realFile.startsWith(realBase + path.sep)) throw new Error('找不到所选配置表');
  const stat = await fs.stat(filename).catch(() => { throw new Error('找不到所选配置表'); });
  if (!stat.isFile()) throw new Error('找不到所选配置表');
  const table = { id: path.relative(base, filename).replace(/\\/g, '/'), name: path.basename(filename, path.extname(filename)), size: stat.size, modified: stat.mtimeMs, changed: stat.ctimeMs };
  const signature = `${table.size}:${table.modified}:${table.changed}`;
  let parsed = cache.get(filename);
  if (force || parsed?.signature !== signature) {
    parsed = { signature, ...enrichGmTable(parseWorkbook(await fs.readFile(filename)), table.name) };
    cache.set(filename, parsed);
  }
  const query = String(term).trim().toLowerCase();
  const matches = query ? parsed.items.filter((item) => Object.values(item).some((value) => String(value).toLowerCase().includes(query))) : parsed.items;
  const currentPage = Math.max(1, Math.min(Math.ceil(matches.length / 20) || 1, Number(page) || 1));
  const idField = ['role_skin_id', 'role_action_id', 'item_id', 'role_id', 'id', 'row_name'].find((field) => parsed.fields.includes(field)) || parsed.fields[0];
  const nameField = ['name_cn', 'item_name', 'weapon_name', 'role_name', 'action_name', 'place_name', 'name', 'desc'].find((field) => parsed.fields.includes(field) && field !== idField) || '';
  return { table, fields: parsed.fields, idField: table.name.startsWith('GM_') && parsed.fields.includes('name') ? 'name' : idField, nameField: table.name.startsWith('GM_') && parsed.fields.includes('desc') ? 'desc' : nameField, count: matches.length, total: parsed.items.length, page: currentPage, pages: Math.ceil(matches.length / 20), items: matches.slice((currentPage - 1) * 20, currentPage * 20) };
}

module.exports = { listTables, searchTable, parseWorkbook };
