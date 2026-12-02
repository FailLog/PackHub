const { execFile } = require('node:child_process');

function command(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, encoding: 'utf8', timeout: 10000 }, (error, stdout, stderr) => {
      if (error) reject(new Error((stderr || stdout || error.message).trim()));
      else resolve(stdout);
    });
  });
}

async function isProcessRunning(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) {
    if (error.code === 'ESRCH') return false;
    if (error.code === 'EPERM') return true;
    throw error;
  }
}

async function stopProcessTree(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('进程 PID 无效');
  if (!await isProcessRunning(pid)) return { stopped: true, alreadyExited: true };
  try {
    await command('taskkill.exe', ['/PID', String(pid), '/T', '/F']);
  } catch (error) { throw new Error('结束进程失败：' + error.message); }
  for (let attempt = 0; attempt < 8; attempt++) {
    if (!await isProcessRunning(pid)) return { stopped: true, alreadyExited: false };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('结束进程后仍检测到该 PID，请检查目标程序是否拒绝退出');
}

module.exports = { isProcessRunning, stopProcessTree };
