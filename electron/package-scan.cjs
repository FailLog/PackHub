const fs = require('node:fs/promises');
const path = require('node:path');

const SKIP = new Set(['.svn', '.git', 'node_modules', '$recycle.bin', 'system volume information']);

async function findExecutables(root, limit = 12) {
  const found = [];
  const queue = [{ folder: root, depth: 0 }];
  let visited = 0;
  for (let index = 0; index < queue.length && visited < 3000 && found.length < limit; index++) {
    const { folder, depth } = queue[index];
    visited++;
    let entries;
    try { entries = await fs.readdir(folder, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith('.exe')) found.push(path.relative(root, path.join(folder, entry.name)));
      if (entry.isDirectory() && depth < 5 && !SKIP.has(entry.name.toLowerCase())) queue.push({ folder: path.join(folder, entry.name), depth: depth + 1 });
      if (found.length >= limit) break;
    }
  }
  found.sort((a, b) => a.length - b.length || a.localeCompare(b));
  return found;
}

async function detectGameExecutable(root) {
  const standard = ['WindowsNoEditor/Calabiyau.exe', 'WindowsNoEditor/Strinova.exe', 'Calabiyau.exe', 'Strinova.exe'];
  const present = [];
  for (const relative of standard) {
    try { if ((await fs.stat(path.join(root, relative))).isFile()) present.push(path.normalize(relative)); } catch {}
  }
  if (present.length === 1) return present[0];
  if (present.length > 1) return '';
  const candidates = await findExecutables(root, 1000);
  const games = candidates.filter((relative) => /^(calabiyau|strinova)\.exe$/i.test(path.basename(relative)));
  if (games.length === 1) return games[0];
  if (games.length > 1) return '';
  const usable = candidates.filter((relative) => !/(?:launcher|updater|update|uninstall|setup|crash|helper|redist|repair|patch)/i.test(path.basename(relative)));
  return usable.length === 1 ? usable[0] : '';
}

async function scanWorkingCopies(root, resolveUrl, options = {}) {
  const queue = [path.resolve(root)];
  const seen = new Set();
  const found = [];
  const unreadablePaths = [];
  let scanned = 0;
  let unreadable = 0;
  let unmatched = 0;
  let lastProgress = 0;
  let currentFolder = '';
  const progress = (force = false) => {
    if (!options.onProgress || (!force && Date.now() - lastProgress < 250)) return;
    lastProgress = Date.now();
    options.onProgress({ root, scanned, found: found.length, unreadable, unmatched, current: currentFolder });
  };
  const recordUnreadable = (folder) => {
    unreadable++;
    if (unreadablePaths.length < 5) unreadablePaths.push(folder);
  };
  while (queue.length && !options.signal?.aborted) {
    const folder = queue.pop();
    currentFolder = folder;
    const key = path.normalize(folder).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    scanned++;
    progress();
    let entries;
    try { entries = await fs.readdir(folder, { withFileTypes: true }); }
    catch { recordUnreadable(folder); progress(); continue; }
    const svn = entries.some((entry) => entry.name.toLowerCase() === '.svn' && entry.isDirectory());
    const sync = entries.some((entry) => entry.name.toLowerCase() === '.windowsnoeditorsync' && entry.isDirectory());
    if (svn || sync) {
      let url = '';
      let sourceUrl = '';
      if (!svn && sync) {
        try { sourceUrl = JSON.parse(await fs.readFile(path.join(folder, '.WindowsNoEditorSync', 'state.json'), 'utf8')).url || ''; }
        catch { /* An incomplete sync is reported as unmatched. */ }
      }
      try { url = resolveUrl ? await resolveUrl(folder, sourceUrl) : sourceUrl; }
      catch { /* A broken working copy is reported as unmatched. */ }
      if ((svn && !resolveUrl) || url) {
        const standardExe = path.join('WindowsNoEditor', 'Calabiyau.exe');
        const hasStandardExe = await fs.access(path.join(folder, standardExe)).then(() => true, () => false);
        const executables = hasStandardExe ? [standardExe] : svn ? await findExecutables(folder) : [];
        const name = path.basename(folder) || folder;
        found.push({ folder, name, category: '', url, sourceType: svn ? 'svn' : 'sync', executable: executables[0] || '', executables });
      } else unmatched++;
    }
    for (const entry of entries) {
      const entryName = entry.name.toLowerCase();
      if (SKIP.has(entryName) || entryName === '.windowsnoeditorsync' || ((svn || sync) && entryName === 'windowsnoeditor')) continue;
      const child = path.join(folder, entry.name);
      if (entry.isDirectory()) queue.push(child);
      else if (entry.isSymbolicLink()) {
        try {
          const target = await fs.realpath(child);
          if ((await fs.stat(target)).isDirectory()) queue.push(target);
        } catch { recordUnreadable(child); }
      }
    }
    progress();
  }
  progress(true);
  return { found, scanned, unreadable, unreadablePaths, unmatched, canceled: Boolean(options.signal?.aborted), limited: unreadable > 0 || Boolean(options.signal?.aborted) };
}

async function scanLocalWorkingCopies(roots, resolveUrl, options = {}) {
  const drives = [...new Map(roots.map((root) => {
    const resolved = path.resolve(root);
    return [resolved.toLowerCase(), resolved];
  })).values()];
  const found = [];
  let scanned = 0;
  let unreadable = 0;
  let unmatched = 0;
  const unreadablePaths = [];
  for (const drive of drives) {
    if (options.signal?.aborted) break;
    const result = await scanWorkingCopies(drive, resolveUrl, { signal: options.signal, onProgress: (progress) => options.onProgress?.({ ...progress, scanned: scanned + progress.scanned, found: found.length + progress.found, unreadable: unreadable + progress.unreadable, unmatched: unmatched + progress.unmatched }) });
    found.push(...result.found);
    scanned += result.scanned;
    unreadable += result.unreadable;
    unmatched += result.unmatched;
    unreadablePaths.push(...result.unreadablePaths.slice(0, Math.max(0, 5 - unreadablePaths.length)));
  }
  const canceled = Boolean(options.signal?.aborted);
  return { roots: drives, found, scanned, unreadable, unreadablePaths, unmatched, canceled, limited: unreadable > 0 || canceled };
}

module.exports = { scanWorkingCopies, scanLocalWorkingCopies, detectGameExecutable };
