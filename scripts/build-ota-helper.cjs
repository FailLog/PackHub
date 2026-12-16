const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

if (process.platform !== 'win32') throw new Error('OTA 安装启动器仅支持 Windows 构建');
const root = path.resolve(__dirname, '..');
const compiler = path.join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
if (!fs.existsSync(compiler)) throw new Error(`缺少 Windows .NET Framework C# 编译器：${compiler}`);
const source = path.join(root, 'electron', 'ota-helper-launcher.cs');
const target = path.join(root, 'electron', 'ota-helper-launcher.exe');
const result = spawnSync(compiler, ['/nologo', '/target:exe', `/out:${target}`, source], { cwd: root, encoding: 'utf8', windowsHide: true });
if (result.status !== 0) throw new Error(result.stderr || result.stdout || result.error?.message || '编译 OTA 安装启动器失败');
console.log(`已编译 OTA 安装启动器：${target}`);
