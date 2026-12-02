const { execFile } = require('node:child_process');
const { parseSvnStatus } = require('./svn-update-check.cjs');

async function cleanupWorkingCopy({ svnPath, folder, signal, onOutput = () => {} }) {
  const command = (args) => new Promise((resolve, reject) => {
    execFile(svnPath, args, { encoding: 'utf8', windowsHide: true, signal, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) { reject(new Error((stderr || error.message).trim())); return; }
      resolve(stdout);
    });
  });
  onOutput('开始执行 SVN 清理（包括外部工作副本）');
  const output = await command(['cleanup', '--include-externals', '--non-interactive', '--', folder]);
  for (const line of output.split(/\r?\n/).filter(Boolean)) onOutput(line);
  onOutput('正在验证工作副本状态');
  const status = parseSvnStatus(await command(['status', '--xml', '--verbose', '--non-interactive', '--', folder]));
  if (status.cleanupRequired) throw new Error('清理后工作副本仍存在锁定，请查看输出');
  if (status.incomplete) return { verified: true, incomplete: true, message: 'SVN 清理完成；工作副本仍有未完成目录，请连接 SVN 后执行更新以补齐文件' };
  return { verified: true, incomplete: false, message: 'SVN 清理完成，工作副本状态验证通过' };
}

module.exports = { cleanupWorkingCopy };
