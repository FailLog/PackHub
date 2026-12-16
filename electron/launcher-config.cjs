const fs = require('node:fs');
const path = require('node:path');
const { validateServer } = require('./server-presets.cjs');

const gameNames = new Set(['calabiyau.exe', 'strinova.exe']);

function fileAt(value, extension) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0')) throw new Error('请选择有效的本地文件');
  const file = fs.realpathSync(value);
  if (!fs.statSync(file).isFile() || path.extname(file).toLowerCase() !== extension) throw new Error(`请选择 ${extension} 文件`);
  return file;
}

function replaceIniValue(content, key, value) {
  const lines = content.split(/(\r?\n)/);
  const pattern = new RegExp(`^(\\s*${key}\\s*=).*$`, 'i');
  let matches = 0;
  for (let index = 0; index < lines.length; index += 2) {
    if (pattern.test(lines[index])) { lines[index] = lines[index].replace(pattern, (_, prefix) => `${prefix}${value}`); matches++; }
  }
  if (matches !== 1) throw new Error(`${key} 字段${matches ? '重复' : '不存在'}，请检查配置文件`);
  return lines.join('');
}

function readIni(file) {
  const buffer = fs.readFileSync(file);
  const hasBom = buffer.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]));
  return { text: buffer.toString('utf8'), bom: hasBom };
}

function iniValue(content, key) {
  const matches = [...content.matchAll(new RegExp(`^\\s*${key}\\s*=\\s*(.*?)\\s*$`, 'gim'))];
  return matches.length === 1 ? matches[0][1] : '';
}

function readLauncherConfig({ launcherExe, region, savedRoot }) {
  const launcher = fileAt(launcherExe, '.exe');
  if (!['cn', 'overseas'].includes(region)) throw new Error('请选择国服或海外服');
  const config = path.join(path.dirname(launcher), 'config.ini');
  if (!fs.existsSync(config)) throw new Error('启动器目录下未找到 config.ini');
  const launcherVersion = iniValue(readIni(config).text, 'CurrentGameVersion');
  const gamePath = iniValue(readIni(config).text, 'GamePath');
  const gameName = region === 'cn' ? 'Calabiyau.exe' : 'Strinova.exe';
  const currentGameInstalled = Boolean(gamePath && fs.existsSync(path.join(gamePath, gameName)));
  const dns = path.join(savedRoot, region === 'cn' ? 'Calabiyau' : 'Strinova', 'Saved', 'DnsConfig.ini');
  const currentDns = fs.existsSync(dns) ? readIni(dns).text : '';
  return { launcherVersion, gamePath, currentGameInstalled, dirServer: iniValue(currentDns, 'DirServer'), dirVersion: iniValue(currentDns, 'DirServerVersion') };
}

function currentGameExecutable({ launcherExe, region }) {
  const launcher = fileAt(launcherExe, '.exe');
  if (!['cn', 'overseas'].includes(region)) throw new Error('请选择国服或海外服');
  const config = path.join(path.dirname(launcher), 'config.ini');
  if (!fs.existsSync(config)) throw new Error('启动器目录下未找到 config.ini');
  const gamePath = iniValue(readIni(config).text, 'GamePath');
  if (!gamePath) throw new Error('config.ini 未设置 GamePath');
  const expected = region === 'cn' ? 'Calabiyau.exe' : 'Strinova.exe';
  const other = region === 'cn' ? 'Strinova.exe' : 'Calabiyau.exe';
  if (fs.existsSync(path.join(gamePath, other)) && !fs.existsSync(path.join(gamePath, expected))) throw new Error('当前包体与启动器地区不匹配');
  if (!fs.existsSync(path.join(gamePath, expected))) throw new Error(`当前包体不存在：${path.join(gamePath, expected)}`);
  return fileAt(path.join(gamePath, expected), '.exe');
}
function officialLauncherVersion(launcherExe, officialGamePath, includeBackup = true) {
  const config = path.join(path.dirname(fileAt(launcherExe, '.exe')), 'config.ini');
  const wanted = path.resolve(officialGamePath).toLowerCase();
  for (const file of includeBackup ? [config, `${config}.packagehub.bak`] : [config]) {
    if (!fs.existsSync(file)) continue;
    const content = readIni(file).text;
    const gamePath = iniValue(content, 'GamePath');
    const version = iniValue(content, 'CurrentGameVersion');
    if (gamePath && path.resolve(gamePath).toLowerCase() === wanted && /^\d+\.\d+\.\d+\.\d+$/.test(version) && version !== '9.9.9.99') return version;
  }
  return '';
}

function writeIni(file, text, bom) {
  const temporary = `${file}.packagehub-${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, `${bom && !text.startsWith('\ufeff') ? '\ufeff' : ''}${text}`, 'utf8');
    fs.renameSync(temporary, file);
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}

function configureLauncher({ launcherExe, gameExe, region, dirServer, dirVersion = '0.0.0.0', launcherVersion = '9.9.9.99', preserveDns = false, disableDns = false, preserveGame = false, savedRoot }) {
  const launcher = fileAt(launcherExe, '.exe');
  const game = fileAt(gameExe, '.exe');
  if (!['cn', 'overseas'].includes(region)) throw new Error('请选择国服或海外服');
  if (!gameNames.has(path.basename(game).toLowerCase()) || path.basename(game).toLowerCase() !== (region === 'cn' ? 'calabiyau.exe' : 'strinova.exe')) throw new Error('游戏 EXE 与所选地区不匹配');
  if (!preserveDns && !disableDns && !/^\d+\.\d+\.\d+\.\d+$/.test(dirVersion)) throw new Error('DirServerVersion 需要四段数字版本号');
  if (!preserveGame && !/^\d+\.\d+\.\d+\.\d+$/.test(launcherVersion)) throw new Error('启动器版本号需要四段数字');
  const server = preserveDns || disableDns ? '' : validateServer(dirServer);
  const config = path.join(path.dirname(launcher), 'config.ini');
  if (!fs.existsSync(config)) throw new Error('启动器目录下未找到 config.ini');
  const current = preserveGame ? null : readIni(config);
  const gamePath = path.dirname(game).replace(/\\/g, '/');
  let next = preserveGame ? '' : replaceIniValue(current.text, 'CurrentGameVersion', launcherVersion);
  if (!preserveGame) next = replaceIniValue(next, 'GamePath', gamePath);
  const saved = path.join(savedRoot, region === 'cn' ? 'Calabiyau' : 'Strinova', 'Saved');
  const dns = path.join(saved, 'DnsConfig.ini');
  const nextDns = `[DirSetting]\r\nDirServerVersion=${dirVersion}\r\nDirServer=${server}\r\n`;
  const backup = `${config}.packagehub.bak`;
  if (!preserveGame && !fs.existsSync(backup)) fs.copyFileSync(config, backup, fs.constants.COPYFILE_EXCL);
  if (disableDns) {
    disableAdvance(region, savedRoot);
  } else if (!preserveDns) {
    fs.mkdirSync(saved, { recursive: true });
    if (fs.existsSync(dns) && !fs.existsSync(`${dns}.packagehub.bak`)) fs.copyFileSync(dns, `${dns}.packagehub.bak`, fs.constants.COPYFILE_EXCL);
    writeIni(dns, nextDns, false);
    if (fs.existsSync(dns + '.off')) fs.unlinkSync(dns + '.off');
  }
  if (!preserveGame) writeIni(config, next, current.bom);
  return { launcher, gamePath, config, dns, backup: preserveGame ? null : backup, server };
}

function disableAdvance(region, savedRoot) {
  if (!['cn', 'overseas'].includes(region)) throw new Error('请选择国服或海外服');
  const saved = path.join(savedRoot, region === 'cn' ? 'Calabiyau' : 'Strinova', 'Saved');
  const dns = path.join(saved, 'DnsConfig.ini');
  const inactive = dns + '.off';
  if (!fs.existsSync(dns)) return { changed: false, inactive };
  const destination = fs.existsSync(inactive) ? `${inactive}-${Date.now()}` : inactive;
  fs.renameSync(dns, destination);
  return { changed: true, inactive: destination };
}

module.exports = { configureLauncher, currentGameExecutable, officialLauncherVersion, disableAdvance, replaceIniValue, readLauncherConfig };
