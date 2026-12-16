const path = require('node:path');

function resolveSvnPath({ env = process.env, existsSync = require('node:fs').existsSync, registryDirectories = [] } = {}) {
  const candidates = [env.SVN_EXE];
  for (const entry of String(env.PATH || env.Path || '').split(path.delimiter)) {
    if (entry.trim()) candidates.push(path.join(entry.trim().replace(/^"|"$/g, ''), 'svn.exe'));
  }
  for (const root of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs')].filter(Boolean)) {
    candidates.push(path.join(root, 'TortoiseSVN', 'bin', 'svn.exe'));
  }
  for (const directory of registryDirectories) {
    if (!directory) continue;
    candidates.push(path.join(directory, 'bin', 'svn.exe'), path.join(directory, 'svn.exe'));
  }
  const seen = new Set();
  for (const candidate of candidates) {
    if (!candidate) continue;
    const normalized = path.normalize(candidate.trim().replace(/^"|"$/g, ''));
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    try { if (existsSync(normalized)) return normalized; } catch {}
  }
  return '';
}

module.exports = { resolveSvnPath };
