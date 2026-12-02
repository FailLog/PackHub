const nativeFs = process.versions.electron ? require('original-fs') : require('node:fs');
const fs = nativeFs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const { setTimeout: delay } = require('node:timers/promises');
const sax = require('sax');

// Limits recovered from SVNLiteSync's svn_client.py and syncer.py.
const CHUNK_BYTES = 8 * 1024 ** 2;
const SMALL_FILE_BYTES = 64 * 1024 ** 2;
const BATCH_FILE_BYTES = 1024 ** 2;
const BATCH_BYTES = 16 * 1024 ** 2;
const SMALL_WRITE_BATCH_BYTES = 500 * 1024 ** 2;
const MAX_PARALLEL_SMALL_WRITES = 4;
const MEMORY_HIGH_WATERMARK_RATIO = 0.5;
const WINDOWS_COMMAND_LENGTH_LIMIT = 24000;

// SVNLiteSync measures the Windows command line in UTF-16 code units with a
// full-length revision peg on every target; approximate that here.
function catCommandLength(urls) {
  return Buffer.byteLength(urls.map((url) => `${url}@999999999999`).join(' '), 'utf16le');
}

async function syncFile(file) {
  // Durability is best effort: some Windows filesystems reject fsync.
  try {
    const handle = await fs.open(file, 'r+');
    try { await handle.sync(); } finally { await handle.close(); }
  } catch (error) {
    if (!['EPERM', 'ENOTSUP', 'EINVAL', 'EBADF'].includes(error.code)) throw error;
  }
}

function orderDownloads(entries) {
  const ordered = [...entries].sort((a, b) => a[1].size - b[1].size || a[0].localeCompare(b[0]));
  const small = ordered.filter(([, file]) => file.size <= SMALL_FILE_BYTES);
  const large = ordered.filter(([, file]) => file.size > SMALL_FILE_BYTES);
  const result = [];
  let i = 0;
  let j = 0;
  while (i < small.length || j < large.length) {
    let size = 0;
    while (i < small.length && size < SMALL_WRITE_BATCH_BYTES) {
      const item = small[i++];
      result.push(item);
      size += item[1].size;
    }
    if (j < large.length) result.push(large[j++]);
  }
  return result;
}

function downloadGroups(entries, fileUrl) {
  const groups = [];
  let batch = [];
  let size = 0;
  const flush = () => { if (batch.length) groups.push(batch); batch = []; size = 0; };
  for (const entry of orderDownloads(entries)) {
    if (entry[1].size > BATCH_FILE_BYTES) { flush(); groups.push([entry]); continue; }
    const candidate = [...batch, entry];
    if (batch.length >= 32 || size + entry[1].size > BATCH_BYTES || catCommandLength(candidate.map(([name]) => fileUrl(name))) > WINDOWS_COMMAND_LENGTH_LIMIT) flush();
    batch.push(entry);
    size += entry[1].size;
  }
  flush();
  return groups;
}

// Mirrors SVNLiteSync's condition-variable gate: at most four small writes run
// together, a large write is exclusive, and small writes get a 500 MiB batch
// before yielding to a waiting large write (so neither side starves).
function createWriteGate(signal) {
  const queue = [];
  let smallActive = 0;
  let largeActive = false;
  let smallBytesSinceLarge = 0;
  let smallWaiters = 0;
  let largeWaiters = 0;
  const pump = () => {
    if (signal?.aborted) {
      while (queue.length) queue.shift().reject(signal.reason);
      return;
    }
    for (;;) {
      let granted = false;
      const largeIndex = queue.findIndex((item) => item.large);
      if (largeIndex >= 0) {
        const item = queue[largeIndex];
        if (!largeActive && smallActive === 0 && !(smallWaiters > 0 && smallBytesSinceLarge < SMALL_WRITE_BATCH_BYTES)) {
          queue.splice(largeIndex, 1);
          largeWaiters--;
          largeActive = true;
          item.resolve(() => { largeActive = false; smallBytesSinceLarge = 0; pump(); });
          granted = true;
        }
      }
      if (granted) continue;
      for (let index = 0; index < queue.length;) {
        const item = queue[index];
        if (item.large || largeActive || smallActive >= MAX_PARALLEL_SMALL_WRITES
          || (largeWaiters > 0 && smallBytesSinceLarge >= SMALL_WRITE_BATCH_BYTES)) { index++; continue; }
        queue.splice(index, 1);
        smallWaiters--;
        smallActive++;
        item.resolve(() => {
          smallActive = Math.max(0, smallActive - 1);
          smallBytesSinceLarge += Math.max(0, item.size);
          pump();
        });
        granted = true;
      }
      if (!granted) return;
    }
  };
  signal?.addEventListener('abort', pump, { once: true });
  return {
    acquire: (size) => new Promise((resolve, reject) => {
      const large = size > SMALL_FILE_BYTES;
      if (large) largeWaiters++; else smallWaiters++;
      queue.push({ large, size, resolve, reject });
      pump();
    }),
    close: () => signal?.removeEventListener('abort', pump)
  };
}

// SVNLiteSync keeps concurrent reservations below half the budget, while a
// single reservation may use the whole budget when nothing else is active.
function createMemoryBudget(limit, signal) {
  let used = 0;
  const pending = [];
  const highWatermark = limit * MEMORY_HIGH_WATERMARK_RATIO;
  const pump = () => {
    while (pending.length) {
      if (signal?.aborted) { pending.shift().reject(signal.reason); continue; }
      const item = pending[0];
      if (used + item.size > highWatermark && used > 0) break;
      if (used + item.size > limit) {
        pending.shift();
        item.reject(new Error(`single download exceeds memory budget: ${item.size} > ${limit}`));
        continue;
      }
      pending.shift();
      used += item.size;
      item.resolve(() => { used = Math.max(0, used - item.size); pump(); });
    }
  };
  signal?.addEventListener('abort', pump, { once: true });
  return {
    reserve: (size) => new Promise((resolve, reject) => { pending.push({ size, resolve, reject }); pump(); }),
    close: () => signal?.removeEventListener('abort', pump)
  };
}

function translatedTargets(xml) {
  const result = new Set();
  const parser = sax.parser(true);
  let target = '';
  parser.onopentag = (node) => {
    if (node.name === 'target') target = decodeURIComponent(node.attributes.path).replace(/@\d+$/, '');
    if (node.name === 'property' && ['svn:eol-style', 'svn:keywords'].includes(node.attributes.name)) result.add(target);
  };
  parser.write(xml).close();
  return result;
}

async function transferFiles({ entries, revision, fileUrl, command, svnPath, downloadsDir, signal: parentSignal, onBytes, onMessage, onFile, onFailure, downloadWorkers = 4, memoryLimitMiB = 256 }) {
  const controller = new AbortController();
  const abort = () => controller.abort(parentSignal.reason);
  parentSignal?.addEventListener('abort', abort, { once: true });
  if (parentSignal?.aborted) abort();
  const signal = controller.signal;
  const memoryLimit = Math.max(64, Math.min(4096, Number(memoryLimitMiB) || 256)) * 1024 ** 2;
  const budget = createMemoryBudget(memoryLimit, signal);
  const disk = createWriteGate(signal);
  const writes = new Set();
  let firstFailure;
  const fail = (error) => {
    if (!firstFailure) { firstFailure = error; onFailure?.(error); }
    controller.abort(error);
  };
  let next = 0;
  const groups = downloadGroups(entries, fileUrl);
  const stage = async (entry, buffer, hash, releaseMemory) => {
    const temporary = path.join(downloadsDir, `${crypto.randomUUID()}.part`);
    const write = (async () => {
      const releaseDisk = await disk.acquire(buffer.length);
      try {
        signal?.throwIfAborted();
        onMessage?.(`写入 ${entry[0]}`);
        await fs.writeFile(temporary, buffer, { signal });
        await syncFile(temporary);
        await onFile(entry, temporary, { hash, size: buffer.length });
      } finally { releaseDisk(); }
    })().catch(fail).finally(async () => {
      await fs.rm(temporary, { force: true }).catch(() => {});
      releaseMemory();
      writes.delete(write);
    });
    writes.add(write);
  };
  const single = async (entry) => {
    const [name, file] = entry;
    if (file.translated === undefined) {
      // A single cat may expand keywords or line endings beyond the list size.
      try {
        const xml = await command(svnPath, ['proplist', '--xml', '-r', String(revision), fileUrl(name)], { signal });
        file.translated = translatedTargets(xml).size > 0;
      } catch (error) {
        if (signal.aborted) throw error;
        file.translated = true; // Stream safely when the output size is unknown.
      }
    }
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      const temporary = path.join(downloadsDir, `${crypto.randomUUID()}.part`);
      let received = 0;
      try {
        const hash = crypto.createHash('sha1');
        await command(svnPath, ['cat', '-r', String(revision), fileUrl(name)], { signal, consume: async (stream) => {
          // Keep downloads in memory up to the high watermark, then let the
          // independent disk queue drain. Large downloads fall back to streams.
          if (!file.translated && file.size <= memoryLimit / 2 && file.size + CHUNK_BYTES <= memoryLimit) {
            const release = await budget.reserve(file.size + CHUNK_BYTES);
            const buffer = Buffer.allocUnsafe(file.size);
            let buffered = 0;
            try {
              for await (const chunk of stream) {
                received += chunk.length;
                onBytes?.(chunk.length, name);
                if (received > file.size) throw new Error(`SVN 文件长度不匹配：${name}`);
                chunk.copy(buffer, buffered);
                buffered += chunk.length;
                hash.update(chunk);
              }
              if (buffered !== file.size) throw new Error(`SVN 文件长度不匹配：${name}`);
              return { buffer, hash: hash.digest('hex'), release };
            } catch (error) { release(); throw error; }
          }
          const releaseDisk = await disk.acquire(file.size);
          try {
            onMessage?.(`下载并写入 ${name}`);
            await pipeline(stream, new Transform({ transform(chunk, _encoding, callback) {
              received += chunk.length;
              hash.update(chunk);
              onBytes?.(chunk.length, name);
              callback(null, chunk);
            } }), nativeFs.createWriteStream(temporary, { highWaterMark: CHUNK_BYTES }), { signal });
            if (!file.translated && received !== file.size) throw new Error(`SVN 文件长度不匹配：${name}`);
            await syncFile(temporary);
            return { hash: hash.digest('hex'), size: received };
          } finally { releaseDisk(); }
        } }).then(async (result) => {
          if (result.buffer) await stage(entry, result.buffer, result.hash, result.release);
          else await onFile(entry, temporary, result);
        });
        return;
      } catch (error) {
        if (received) onBytes?.(-received, name);
        if (signal?.aborted || attempt >= 2 || !/E170013|E175002|E730054|E730060|E120108|timed? ?out|connection|network|连接|超时/i.test(error.message) || /E170001|E215004|authentication|authorization|certificate/i.test(error.message)) throw error;
        onMessage?.(`重试 ${attempt + 1}/2：${name}`);
        await delay(1000 * 2 ** attempt, undefined, { signal });
      } finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
    }
  };
  const batch = async (group) => {
    const urls = group.map(([name]) => fileUrl(name));
    let properties;
    try { properties = translatedTargets(await command(svnPath, ['proplist', '--xml', '-r', String(revision), ...urls], { signal })); }
    catch (error) {
      if (signal?.aborted) throw error;
      onMessage?.('无法确认 SVN 属性，改为逐文件下载');
      for (const entry of group) await single([entry[0], { ...entry[1], translated: true }]);
      return;
    }
    // SVN may echo the drive letter with a different case than the request URL.
    const propertyTargets = new Set([...properties].map((target) => target.toLowerCase()));
    const translated = group.filter(([name]) => propertyTargets.has(decodeURIComponent(fileUrl(name)).replace(/@\d+$/, '').toLowerCase()));
    const raw = group.filter((entry) => !translated.includes(entry));
    for (const [, file] of raw) file.translated = false;
    for (const [name, file] of translated) await single([name, { ...file, translated: true }]);
    if (!raw.length) return;
    if (raw.length === 1) return single(raw[0]);
    const expected = raw.reduce((sum, [, file]) => sum + file.size, 0);
    const release = await budget.reserve(expected * 2 + CHUNK_BYTES);
    let received = 0;
    try {
      const buffers = await command(svnPath, ['cat', '-r', String(revision), ...raw.map(([name]) => fileUrl(name))], { signal, consume: async (stream) => {
        const parts = [];
        for await (const chunk of stream) {
          received += chunk.length;
          onBytes?.(chunk.length, raw[0][0]);
          if (received > expected) throw new Error('SVN 批量文件边界不匹配');
          parts.push(chunk);
        }
        if (received !== expected) throw new Error('SVN 批量文件长度不匹配');
        return Buffer.concat(parts);
      } });
      // Only stage after exact boundaries, EOF, and a successful SVN exit.
      let offset = 0;
      let outstanding = raw.length;
      for (const entry of raw) {
        const bytes = buffers.subarray(offset, offset + entry[1].size);
        offset += entry[1].size;
        await stage(entry, bytes, crypto.createHash('sha1').update(bytes).digest('hex'), () => { if (--outstanding === 0) release(); });
      }
    } catch (error) {
      release();
      if (received) onBytes?.(-received, raw[0][0]);
      if (signal?.aborted) throw error;
      onMessage?.('批量下载未通过校验，改为逐文件下载');
      for (const item of raw) await single(item);
    }
  };
  try {
    const worker = async () => {
      try {
        while (next < groups.length && !firstFailure) {
          signal?.throwIfAborted();
          const group = groups[next++];
          if (group.length > 1) await batch(group); else await single(group[0]);
        }
      } catch (error) { fail(error); }
    };
    await Promise.allSettled(Array.from({ length: Math.min(Math.max(1, Number(downloadWorkers) || 4), 16, groups.length) }, worker));
    await Promise.all([...writes]);
    if (firstFailure) throw firstFailure;
    signal?.throwIfAborted();
  } finally {
    budget.close(); disk.close();
    parentSignal?.removeEventListener('abort', abort);
  }
}

module.exports = { transferFiles, downloadGroups, catCommandLength, createMemoryBudget, createWriteGate, syncFile };
