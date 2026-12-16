const { spawn } = require('node:child_process');
const path = require('node:path');

function spawnPortableInstaller({ launcher = path.join(__dirname, 'ota-helper-launcher.exe'), helper, parentId, source, target, marker, started, version, token, log, userDataDir = '' }) {
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', helper, '-ParentId', String(parentId), '-Source', source, '-Target', target, '-Marker', marker, '-Started', started, '-Version', version, '-Token', token, '-Log', log];
  if (userDataDir) args.push('-UserDataDir', userDataDir);
  return spawn(launcher, args, { cwd: path.dirname(target), windowsHide: true, stdio: 'ignore' });
}

module.exports = { spawnPortableInstaller };
