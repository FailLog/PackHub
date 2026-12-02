const path = require('node:path');
const { spawn } = require('node:child_process');

async function startLauncher(launcher, { spawnProcess = spawn, openPath } = {}) {
  try {
    const child = spawnProcess(launcher, [], { cwd: path.dirname(launcher), detached: true, windowsHide: false, stdio: 'ignore' });
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    child.unref();
    return { pid: child.pid || null };
  } catch (error) {
    if (process.platform === 'win32' && ['EACCES', 'EPERM'].includes(error.code)) {
      if (!openPath) throw new Error('启动器需要管理员权限，请通过 Windows 授权后重试。', { cause: error });
      const message = await openPath(launcher);
      if (message) throw new Error(`启动器未运行：${message}`, { cause: error });
      return { requested: true };
    }
    throw error;
  }
}

module.exports = { startLauncher };
