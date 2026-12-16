const fs = require('node:fs');
const path = require('node:path');

const environments = Object.freeze(['主干', '预发布', '发布']);
const pipelines = Object.freeze({
  '主干': { outer: 'p-4ef6e0a9d2354b15ac8cefd9fdec629a', battle: 'p-86db2921d0b8478790a767bbb6a7fcb3' },
  '预发布': { outer: 'p-85053a418b204cd5997c643e279d8c90', battle: 'p-2e78f47d2d77449bbc5962d062520cca' },
  '发布': { outer: 'p-b11fdc80afe64d539c5f5414a254ffe9', battle: 'p-67b964acbaa84e7fbeb691957e42e944' },
});

function resourceRole(item, environment) {
  if (item?.kind !== 'resource' || item.category !== environment || item.region === 'overseas') return '';
  if (item.resourceType === 'server' && item.name.includes('战斗服')) return 'battle';
  if (item.name.includes('外围服')) return 'outer';
  return '';
}

function resourceFiles(outer, battle) {
  if (!outer || !battle) throw new Error('请先关联外围服和战斗服资源');
  for (const item of [outer, battle]) {
    if (!path.isAbsolute(item.folder || '') || /\p{Script=Han}/u.test(item.folder)) throw new Error('私服资源路径必须为不含中文的绝对路径');
    if (!fs.existsSync(path.join(item.folder, '.svn'))) throw new Error(`${item.name} 不是可用的 SVN 工作副本`);
  }
  const start = path.join(outer.folder, 'bin', 'start.bat');
  const config = path.join(outer.folder, 'bin', 'conf_publish', 'dsagent.conf');
  const candidates = [path.join(battle.folder, 'PMServer.exe'), path.join(battle.folder, 'WindowsServer', 'PMServer.exe')];
  const executable = candidates.find((file) => fs.existsSync(file));
  if (!fs.existsSync(start)) throw new Error('外围服缺少 bin\\start.bat');
  if (!fs.existsSync(config)) throw new Error('外围服缺少 bin\\conf_publish\\dsagent.conf');
  if (!executable) throw new Error('战斗服缺少 PMServer.exe');
  return { start, config, executable, logs: path.join(outer.folder, 'bin', 'logs') };
}

function patchDsagent(content, executable) {
  const text = Buffer.isBuffer(content) ? content.toString('latin1') : String(content);
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const windows = lines.findIndex((line) => /^\s*if\s+platform\s*==\s*["']windows["']\s+then\s*$/.test(line));
  const target = lines.findIndex((line, index) => index > windows && /^\s*set_env\(\s*["']HIVE_DS_PATH["']\s*,/.test(line));
  if (windows < 0 || target < 0 || target > windows + 5) throw new Error('dsagent.conf 中找不到 Windows HIVE_DS_PATH 配置');
  const indent = /^\s*/.exec(lines[target])[0];
  const value = executable.replace(/\\/g, '\\\\');
  lines[target] = `${indent}set_env("HIVE_DS_PATH", "${value}")`;
  return Buffer.from(lines.join(newline), 'latin1');
}

function configureDsagent(config, executable) {
  const before = fs.readFileSync(config);
  const after = patchDsagent(before, executable);
  if (before.equals(after)) return false;
  const backup = `${config}.packagehub.bak`;
  if (!fs.existsSync(backup)) fs.copyFileSync(config, backup);
  const temporary = `${config}.packagehub.tmp`;
  try { fs.writeFileSync(temporary, after); fs.renameSync(temporary, config); }
  finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  return true;
}

module.exports = { environments, pipelines, resourceRole, resourceFiles, patchDsagent, configureDsagent };
