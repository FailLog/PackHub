const { execFile } = require('node:child_process');
const path = require('node:path');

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
  } catch (error) {
    if (await isProcessRunning(pid)) {
      let descendants = [];
      if (process.platform === 'win32') {
        try {
          const script = path.join(__dirname.replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked'), 'process-descendants.ps1');
          const output = await command('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-TargetPid', String(pid)]);
          descendants = output.split(/\r?\n/).map(Number).filter((value) => Number.isSafeInteger(value) && value > 0);
        } catch { /* The root process can still be stopped directly. */ }
      }
      try {
        for (const target of [...descendants, pid]) {
          try { process.kill(target, 'SIGKILL'); }
          catch (killError) { if (killError.code !== 'ESRCH') throw killError; }
        }
      } catch (fallbackError) { throw new Error(`结束进程失败：${error.message}；直接结束也失败：${fallbackError.message}`); }
      for (const target of descendants) if (await isProcessRunning(target)) throw new Error(`结束进程后子进程 ${target} 仍在运行`);
    }
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    if (!await isProcessRunning(pid)) return { stopped: true, alreadyExited: false };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('结束进程后仍检测到该 PID，请检查目标程序是否拒绝退出');
}

module.exports = { isProcessRunning, stopProcessTree };
