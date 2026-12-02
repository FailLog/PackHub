// Game packages can contain ASAR files. Electron's virtual filesystem opens
// archives during stat/lstat and can prevent their subsequent replacement.
const nativeFs = process.versions.electron ? require('original-fs') : require('node:fs');
const fs = nativeFs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { transferFiles } = require('./lightweight-transfer.cjs');
const { spawn } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const sax = require('sax');
const { setTimeout: delay } = require('node:timers/promises');

const STATE_DIR = '.WindowsNoEditorSync';
const STATE_FILE = 'state.json';
const MIN_FREE_SPACE_BUFFER_BYTES = 5 * 1024 ** 2;

function normalizedUrl(value) { return String(value || '').replace(/\/+$/, ''); }
function statePath(folder) { return path.join(folder, STATE_DIR, STATE_FILE); }

function formatBytes(size) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = Math.max(0, Number(size) || 0);
  let index = 0;
  while (value >= 1024 && index < units.length - 1) { value /= 1024; index++; }
  return `${index ? value.toFixed(1) : Math.round(value)} ${units[index]}`;
}

// SVNLiteSync probes writability and reserves 5% (at least 5 MiB) of free
// space before a transfer, failing early instead of leaving a partial package.
async function preflightStorage(folder, requiredBytes, action, onProgress, statfs = fs.statfs) {
  const probe = path.join(folder, `svn_lite_sync_probe_${crypto.randomUUID()}`);
  await fs.mkdir(folder, { recursive: true });
  try {
    const handle = await fs.open(probe, 'wx');
    try { await handle.writeFile('ok'); } finally { await handle.close(); }
  } catch (error) {
    throw new Error(`本地目录不可写：${folder}（${error.message}）`);
  } finally { await fs.rm(probe, { force: true }); }
  const stats = await statfs(folder);
  const free = Number(stats.bsize) * Number(stats.bavail);
  const safety = Math.max(MIN_FREE_SPACE_BUFFER_BYTES, Math.floor(Math.max(0, requiredBytes) / 20));
  const required = Math.max(0, requiredBytes) + safety;
  onProgress?.({ message: `磁盘检查：需要约 ${formatBytes(required)}，可用 ${formatBytes(free)}` });
  if (free < required) throw new Error(`磁盘空间不足：${action}需要约 ${formatBytes(required)}，当前仅剩 ${formatBytes(free)}。`);
  return { free, required };
}

// SVNPack's defaults exclude generated data, logs and synchronization metadata.
// Accept both a WindowsNoEditor branch and its parent as the configured root.
function ignoredPath(name) {
  const relative = name.replace(/^WindowsNoEditor\//i, '');
  return /(^|\/)(\.svn|\.WindowsNoEditorSync)(\/|$)/i.test(name)
    || /^(Cache|Engine\/Saved|PM\/Saved)(\/|$)/i.test(relative)
    || /^PM\/Binaries\/Win64\/[^/]*Log(\/|$)/i.test(relative);
}

async function replaceDownloadedFile(source, destination, { signal, rename = fs.rename, delay: wait = delay } = {}) {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    try { await rename(source, destination); return; }
    catch (error) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      if (attempt === 4) {
        const failure = new Error(`无法替换文件：${destination}。文件可能正在运行或被系统占用，请关闭该包体的游戏和相关程序后重试；若仍失败，请检查文件权限。原文件已保留。`, { cause: error });
        failure.code = error.code;
        throw failure;
      }
      await wait(250 * (attempt + 1), undefined, { signal });
    }
  }
}

async function svnCommand(svnPath, args, { signal, outputFile, onBytes, onChunk, consume } = {}) {
  signal?.throwIfAborted();
  const child = spawn(svnPath, ['--non-interactive', ...args], { windowsHide: true, signal });
  const errors = [];
  let spawnError;
  child.stderr.on('data', (chunk) => errors.push(chunk));
  const finished = new Promise((resolve, reject) => {
    child.once('error', (error) => { spawnError = error; });
    child.once('close', (code) => code === 0 && !spawnError ? resolve() : reject(spawnError || new Error(Buffer.concat(errors).toString('utf8').trim() || `svn exited with code ${code}`)));
  });
  const reading = (async () => {
    if (consume) return consume(child.stdout);
    if (outputFile) {
      const stream = new Transform({ transform(chunk, encoding, callback) {
        onChunk?.(chunk);
        onBytes?.(chunk.length);
        callback(null, chunk);
      } });
      await pipeline(child.stdout, stream, nativeFs.createWriteStream(outputFile));
      return '';
    }
    const chunks = [];
    for await (const chunk of child.stdout) {
      chunks.push(chunk);
      onBytes?.(chunk.length);
    }
    return Buffer.concat(chunks).toString('utf8');
  })().catch((error) => { child.kill(); throw error; });
  const [output, exit] = await Promise.allSettled([reading, finished]);
  if (output.status === 'rejected') throw output.reason;
  if (exit.status === 'rejected') {
    output.value?.release?.();
    throw exit.reason;
  }
  return output.value;
}

async function getLatestRevision({ svnPath, url, signal, command = svnCommand }) {
  const text = await command(svnPath, ['info', '-r', 'HEAD', '--show-item', 'revision', `${normalizedUrl(url)}@HEAD`], { signal });
  const revision = Number(text.trim());
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('无法读取 SVN 最新修订号');
  return revision;
}

function validRelativePath(value) {
  const parts = value.split('/');
  if (!value || parts.some((part) => !part || part === '.' || part === '..' || part.includes('\\') || part.includes(':') || part.includes('\0')) || parts.some((part) => ['.svn', STATE_DIR.toLowerCase()].includes(part.toLowerCase()))) {
    throw new Error(`SVN 文件路径无效：${value}`);
  }
  return parts;
}

function parseFileList(xml) {
  const files = new Map();
  const parser = sax.parser(true, { trim: false });
  let entry = null;
  let field = '';
  parser.onopentag = (node) => {
    if (node.name === 'entry') entry = { kind: node.attributes.kind, revision: 0, name: '', size: '', committedAt: '', author: '' };
    else if (entry && node.name === 'commit') entry.revision = Number(node.attributes.revision);
    else if (entry && ['name', 'size', 'date', 'author'].includes(node.name)) field = node.name === 'date' ? 'committedAt' : node.name;
  };
  parser.ontext = (value) => { if (entry && field) entry[field] += value; };
  parser.oncdata = (value) => { if (entry && field) entry[field] += value; };
  parser.onclosetag = (name) => {
    if (name === field || (name === 'date' && field === 'committedAt')) field = '';
    if (name === 'entry') {
      if (entry.kind === 'file') {
        if (ignoredPath(entry.name)) { entry = null; return; }
        validRelativePath(entry.name);
        if (!Number.isSafeInteger(entry.revision) || entry.revision < 1) throw new Error(`SVN 文件缺少修订号：${entry.name}`);
        if (!Number.isSafeInteger(Number(entry.size)) || Number(entry.size) < 0) throw new Error(`SVN 文件大小无效：${entry.name}`);
        files.set(entry.name, { revision: entry.revision, size: Number(entry.size), committedAt: entry.committedAt, author: entry.author });
      }
      entry = null;
    }
  };
  parser.write(xml).close();
  return files;
}

async function listRemoteFiles({ svnPath, url, revision, signal, command = svnCommand, recursive = true }) {
  const xml = await command(svnPath, ['list', '--xml', ...(recursive ? ['--recursive'] : []), '-r', String(revision), `${normalizedUrl(url)}@${revision}`], { signal });
  return parseFileList(xml);
}

async function loadState(folder) {
  try {
    const state = JSON.parse(await fs.readFile(statePath(folder), 'utf8'));
    if (!state || typeof state.url !== 'string' || !state.files || typeof state.files !== 'object' || Array.isArray(state.files)) throw new Error('轻量包状态文件格式无效');
    state.files = Object.assign(Object.create(null), state.files);
    // Previously tracked generated files become untracked; leave local data alone.
    for (const name of Object.keys(state.files)) if (ignoredPath(name)) delete state.files[name];
    return state;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function parseVersionInfo(xml) {
  const result = { buildRevision: '', buildCommittedAt: '', buildAuthor: '' };
  const parser = sax.parser(true, { trim: true });
  let field = '';
  parser.onopentag = (node) => {
    if (node.name === 'commit') result.buildRevision = String(node.attributes.revision || '');
    else if (node.name === 'date') field = 'buildCommittedAt';
    else if (node.name === 'author') field = 'buildAuthor';
  };
  parser.ontext = (value) => { if (field) result[field] += value; };
  parser.oncdata = (value) => { if (field) result[field] += value; };
  parser.onclosetag = (name) => { if ((name === 'date' && field === 'buildCommittedAt') || (name === 'author' && field === 'buildAuthor')) field = ''; };
  parser.write(xml).close();
  return result;
}

async function getLightweightMetadata({ svnPath, url, folder }) {
  const state = await loadState(folder);
  if (!state) throw new Error('轻量包状态文件不存在');
  if (normalizedUrl(state.url) !== normalizedUrl(url)) throw new Error('本地同步地址与包体配置不一致');
  const revision = Number(state.lastSyncedRevision);
  const name = ['WindowsNoEditor/Version.txt', 'Version.txt'].find((candidate) => state.files[candidate]);
  const result = { revision: Number.isSafeInteger(revision) && revision > 0 ? String(revision) : '', buildRevision: '', buildCommittedAt: '', buildAuthor: '', commits: [], error: '' };
  if (!name) return { ...result, error: '版本文件不存在' };
  if (!result.revision) return { ...result, error: '同步修订号不可用' };
  const file = state.files[name];
  if (file.committedAt && !Number.isNaN(Date.parse(file.committedAt))) {
    result.buildRevision = String(file.revision || '');
    result.buildCommittedAt = file.committedAt;
    result.buildAuthor = String(file.author || '');
    return result;
  }
  try {
    const remote = `${normalizedUrl(url)}/${validRelativePath(name).map(encodeURIComponent).join('/')}@${revision}`;
    const xml = await svnCommand(svnPath, ['info', '--xml', '-r', String(revision), remote], { signal: AbortSignal.timeout(15000) });
    const info = parseVersionInfo(xml);
    if (!info.buildCommittedAt || !info.buildRevision) throw new Error('版本文件提交信息缺失');
    return { ...result, ...info };
  } catch (error) {
    return { ...result, error: `版本文件提交时间获取失败：${error.message}` };
  }
}

async function saveState(folder, state) {
  const target = statePath(folder);
  const temporary = `${target}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(state, null, 2), 'utf8');
  try { await fs.rename(temporary, target); }
  catch (error) { await fs.rm(temporary, { force: true }); throw error; }
}

async function targetPath(folder, relative, cache) {
  const parts = validRelativePath(relative);
  let current = folder;
  for (const part of parts) {
    current = path.join(current, part);
    let pending = cache?.get(current);
    if (!pending) {
      pending = fs.lstat(current).catch((error) => {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
        throw error;
      });
      cache?.set(current, pending);
    }
    const item = await pending;
    if (item?.isSymbolicLink()) throw new Error(`同步路径包含链接：${relative}`);
  }
  return current;
}

async function hashFile(file) {
  const hash = crypto.createHash('sha1');
  const stream = nativeFs.createReadStream(file);
  for await (const chunk of stream) hash.update(chunk);
  return hash.digest('hex');
}

async function changesFor(folder, state, remote, signal) {
  const download = [];
  const entries = [...remote];
  const cache = new Map();
  let next = 0;
  const worker = async () => {
    while (next < entries.length) {
      signal?.throwIfAborted();
      const [name, file] = entries[next++];
      const saved = state.files[name];
      if (!saved || Number(saved.revision) !== Number(file.revision)) { download.push([name, file]); continue; }
      const destination = await targetPath(folder, name, cache);
      const stat = await cache.get(destination);
      if (!stat?.isFile() || stat.size !== Number(saved.size)) download.push([name, file]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(16, entries.length) }, worker));
  const deleted = Object.keys(state.files).filter((name) => !remote.has(name));
  return { download, deleted };
}

// Build the desired tree from revision changes instead of listing the entire branch.
async function remoteTree({ svnPath, url, revision, signal, command = svnCommand, state }) {
  const base = Number(state.lastSyncedRevision) || 0;
  if (!base) return listRemoteFiles({ svnPath, url, revision, signal, command });
  if (revision < base) throw new Error(`远端修订 r${revision} 早于本地 r${base}，请检查仓库地址`);
  const remote = new Map(Object.entries(state.files));
  if (base === revision) return remote;
  const xml = await command(svnPath, ['diff', '--summarize', '--xml', '-r', `${base}:${revision}`, `${normalizedUrl(url)}@${revision}`], { signal });
  const changes = [];
  const parser = sax.parser(true);
  let item;
  parser.onopentag = (node) => { if (node.name === 'path') item = { ...node.attributes, value: '' }; };
  parser.ontext = (value) => { if (item) item.value += value; };
  parser.oncdata = parser.ontext;
  parser.onclosetag = (name) => { if (name === 'path') { changes.push(item); item = null; } };
  parser.write(xml).close();
  const root = decodeURIComponent(normalizedUrl(url));
  // Some SVN builds echo the drive letter with a different case than the URL
  // (e.g. file:///d:/... vs file:///D:/...). Compare case-insensitively while
  // keeping the original value so extracted relative paths retain their case.
  const rootKey = root.toLowerCase();
  const changedFiles = new Set();
  const trees = new Set();
  for (const change of changes) {
    const value = decodeURIComponent(change.value);
    const valueKey = value.toLowerCase();
    if (valueKey === rootKey) continue;
    if (!valueKey.startsWith(`${rootKey}/`)) throw new Error('SVN 差异返回了仓库范围以外的路径');
    const name = value.slice(root.length + 1);
    if (ignoredPath(name)) continue;
    validRelativePath(name);
    if (['deleted', 'replaced'].includes(change.item)) {
      for (const key of remote.keys()) if (key === name || key.startsWith(`${name}/`)) remote.delete(key);
    }
    if (change.item === 'deleted' || change.item === 'none' && change.props === 'none') continue;
    if (change.kind === 'file') changedFiles.add(name);
    else if (['added', 'replaced'].includes(change.item)) trees.add(name);
  }
  // A broad change is cheaper to size with one list. Small updates list only
  // affected parent directories and added/replaced subtrees.
  if (changedFiles.size > 8) return listRemoteFiles({ svnPath, url, revision, signal, command });
  const roots = [...trees].filter((name) => ![...trees].some((other) => name !== other && name.startsWith(`${other}/`)));
  for (const name of roots) {
    const subtree = await listRemoteFiles({ svnPath, url: `${normalizedUrl(url)}/${name.split('/').map(encodeURIComponent).join('/')}`, revision, signal, command });
    for (const [relative, file] of subtree) if (!ignoredPath(`${name}/${relative}`)) remote.set(`${name}/${relative}`, file);
  }
  const parents = new Map();
  for (const name of changedFiles) {
    if (roots.some((root) => name.startsWith(`${root}/`))) continue;
    const parent = name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '';
    if (!parents.has(parent)) parents.set(parent, []);
    parents.get(parent).push(name);
  }
  for (const [parent, names] of parents) {
    const listed = await listRemoteFiles({ svnPath, url: `${normalizedUrl(url)}${parent ? `/${parent.split('/').map(encodeURIComponent).join('/')}` : ''}`, revision, signal, command, recursive: false });
    for (const name of names) {
      const file = listed.get(parent ? name.slice(parent.length + 1) : name);
      if (!file) throw new Error(`SVN 差异文件未出现在目标修订中：${name}`);
      remote.set(name, file);
    }
  }
  return remote;
}

const RESUME_FILE = 'transfer-resume.jsonl';
async function fileSignature(file) {
  const stat = await fs.stat(file, { bigint: true });
  return { size: Number(stat.size), mtimeNs: String(stat.mtimeNs), isFile: stat.isFile() };
}

async function readResume(folder, state, revision) {
  const filename = path.join(folder, STATE_DIR, RESUME_FILE);
  let text;
  try { text = await fs.readFile(filename, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  // Only a partially written last line may be ignored. Preserve valid bytes
  // when appending after an interrupted journal write.
  const complete = text.slice(0, text.lastIndexOf('\n') + 1);
  if (!complete) return null;
  const lines = complete.trimEnd().split('\n').map((line) => JSON.parse(line));
  const header = lines.shift();
  if (header.version !== 1 || normalizedUrl(header.url) !== normalizedUrl(state.url) || header.baseRevision !== Number(state.lastSyncedRevision || 0) || header.targetRevision !== revision) return null;
  for (const record of lines) {
    if (ignoredPath(record.name)) continue;
    const destination = await targetPath(folder, record.name);
    const signature = await fileSignature(destination).catch((error) => error.code === 'ENOENT' || error.code === 'ENOTDIR' ? null : Promise.reject(error));
    if (signature?.isFile && signature.size === record.file.size && signature.mtimeNs === record.file.mtimeNs) state.files[record.name] = record.file;
    else delete state.files[record.name];
  }
  return complete;
}

async function checkLightweightUpdates({ svnPath, url, folder, signal, command = svnCommand }) {
  const state = await loadState(folder);
  if (!state) throw new Error('轻量包状态文件不存在');
  if (normalizedUrl(state.url) !== normalizedUrl(url)) throw new Error('本地同步地址与包体配置不一致');
  const revision = await getLatestRevision({ svnPath, url, signal, command });
  const remote = await remoteTree({ svnPath, url, revision, signal, command, state });
  await readResume(folder, state, revision);
  const changes = await changesFor(folder, state, remote, signal);
  return { available: changes.download.length > 0 || changes.deleted.length > 0 || Number(state.targetRevision) > Number(state.lastSyncedRevision), revision, changed: changes.download.length + changes.deleted.length };
}

async function syncLightweight({ svnPath, url, folder, signal, onProgress, command = svnCommand, downloadWorkers = 4, memoryLimitMiB = 256 }) {
  if (await fs.stat(path.join(folder, '.svn')).then(() => true, (error) => error.code === 'ENOENT' ? false : Promise.reject(error))) throw new Error('已有 SVN 工作副本不能作为轻量同步目录');
  const current = await loadState(folder);
  if (current && normalizedUrl(current.url) !== normalizedUrl(url)) throw new Error('本地同步地址与包体配置不一致');
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) controller.abort();
  let journal;
  try {
    const activeSignal = controller.signal;
    const revision = await getLatestRevision({ svnPath, url, signal: activeSignal, command });
    const state = current || { url, lastSyncedRevision: 0, targetRevision: revision, files: Object.create(null) };
    onProgress?.({ message: state.lastSyncedRevision ? `比较 r${state.lastSyncedRevision} → r${revision} 文件差异` : `读取 r${revision} 文件清单`, processed: 0 });
    const remote = await remoteTree({ svnPath, url, revision, signal: activeSignal, command, state });
    const resume = await readResume(folder, state, revision);
    const changes = await changesFor(folder, state, remote, activeSignal);
    if (Number(state.lastSyncedRevision) === revision && !resume && !changes.download.length && !changes.deleted.length) {
      onProgress?.({ message: `已同步至 r${revision}`, processed: 0, total: 0, bytes: 0, totalBytes: 0, speed: 0 });
      return { revision, downloaded: 0, deleted: 0 };
    }
    await fs.mkdir(folder, { recursive: true });
    const stateDir = path.join(folder, STATE_DIR);
    const downloadsDir = path.join(stateDir, 'downloads');
    for (const directory of [stateDir, downloadsDir]) {
      const entry = await fs.lstat(directory).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
      if (entry?.isSymbolicLink()) throw new Error(`轻量同步状态目录不能是链接：${directory}`);
      if (entry && !entry.isDirectory()) throw new Error(`轻量同步状态路径不是目录：${directory}`);
      if (!entry) await fs.mkdir(directory);
    }
    // This directory belongs exclusively to the downloader. Interrupted partial
    // files have no resumable byte ranges and can be removed before a new run.
    for (const entry of await fs.readdir(downloadsDir, { withFileTypes: true })) {
      if (entry.isFile() && /^[\da-f-]{36}\.part$/i.test(entry.name)) await fs.rm(path.join(downloadsDir, entry.name));
    }
    state.targetRevision = revision;
    await saveState(folder, state);
    const header = { version: 1, url: state.url, baseRevision: Number(state.lastSyncedRevision || 0), targetRevision: revision, hashAlgorithm: 'sha1' };
    const resumePath = path.join(stateDir, RESUME_FILE);
    await fs.writeFile(resumePath, resume || `${JSON.stringify(header)}\n`);
    journal = await fs.open(resumePath, 'a');
    let commit = Promise.resolve();
    let processed = 0;
    let bytes = 0;
    let deleted = 0;
    const totalBytes = changes.download.reduce((sum, [, file]) => sum + Number(file.size || 0), 0);
    const started = Date.now();
    let lastProgress = 0;
    const report = (message, force = false) => {
      const now = Date.now();
      if (!force && now - lastProgress < 250) return;
      lastProgress = now;
      onProgress?.({ message, processed, total: changes.download.length, bytes, totalBytes, speed: Math.round(bytes * 1000 / Math.max(1, now - started)) });
    };
    const removeTracked = async (name) => {
      activeSignal.throwIfAborted();
      const destination = await targetPath(folder, name);
      const stat = await fs.stat(destination).catch((error) => error.code === 'ENOENT' || error.code === 'ENOTDIR' ? null : Promise.reject(error));
      if (stat?.isFile() && (!state.files[name].hash || await hashFile(destination) === state.files[name].hash)) {
        await fs.rm(destination);
        deleted++;
      }
      delete state.files[name];
    };
    // Remove tracked blockers for file<->directory changes, preserving locally
    // modified files. Ordinary removals wait until the new downloads succeed.
    const blockers = changes.deleted.filter((name) => changes.download.some(([added]) => added.startsWith(`${name}/`) || name.startsWith(`${added}/`)));
    for (const name of blockers) await removeTracked(name);
    for (const [name] of changes.download) {
      const destination = await targetPath(folder, name);
      const stat = await fs.lstat(destination).catch((error) => error.code === 'ENOENT' || error.code === 'ENOTDIR' ? null : Promise.reject(error));
      if (stat?.isDirectory()) {
        const removeEmpty = async (directory) => {
          for (const entry of await fs.readdir(directory, { withFileTypes: true })) if (entry.isDirectory() && !entry.isSymbolicLink()) await removeEmpty(path.join(directory, entry.name));
          await fs.rmdir(directory);
        };
        try { await removeEmpty(destination); }
        catch (error) { throw new Error(`无法替换目录，目录内仍有本地文件：${name}`, { cause: error }); }
      }
    }
    await preflightStorage(folder, totalBytes, '下载', (result) => onProgress?.(result));
    report('开始传输文件', true);
    await transferFiles({
      entries: changes.download, revision, svnPath, downloadsDir, signal: activeSignal,
      command, downloadWorkers, memoryLimitMiB,
      onFailure: (error) => controller.abort(error),
      fileUrl: (name) => `${normalizedUrl(url)}/${validRelativePath(name).map(encodeURIComponent).join('/')}@${revision}`,
      onBytes: (count, name) => { bytes += count; report(`下载 ${name}`); },
      onMessage: (message) => report(message),
      onFile: (entry, temporary, result) => {
        // A single commit queue makes rename+journal+progress atomic relative
        // to cancellation, while network reads and temporary writes continue.
        const operation = commit.then(async () => {
          activeSignal.throwIfAborted();
          const [name, file] = entry;
          const destination = await targetPath(folder, name);
          await fs.mkdir(path.dirname(destination), { recursive: true });
          await replaceDownloadedFile(temporary, destination, { signal: activeSignal });
          const signature = await fileSignature(destination);
          const saved = { revision: file.revision, size: result.size, hash: result.hash, mtimeNs: signature.mtimeNs, committedAt: file.committedAt, author: file.author };
          await journal.write(`${JSON.stringify({ name, file: saved })}\n`);
          state.files[name] = saved;
          processed++;
          report(`已写入 ${name}`, true);
        });
        commit = operation;
        return operation;
      }
    });
    activeSignal.throwIfAborted();
    report('清理远端已删除的文件并保存状态', true);
    for (const name of changes.deleted) if (state.files[name]) await removeTracked(name);
    state.lastSyncedRevision = revision;
    state.targetRevision = revision;
    state.propertiesRevision = revision;
    await saveState(folder, state);
    await journal.close();
    journal = null;
    await fs.rm(resumePath, { force: true });
    report(`已同步至 r${revision}`, true);
    return { revision, downloaded: changes.download.length, deleted };
  } finally {
    await journal?.close();
    signal?.removeEventListener('abort', abort);
  }
}

module.exports = { syncLightweight, checkLightweightUpdates, getLatestRevision, getLightweightMetadata, replaceDownloadedFile, svnCommand, preflightStorage, formatBytes };
