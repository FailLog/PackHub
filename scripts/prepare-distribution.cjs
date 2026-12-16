const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const presetsFile = path.join(root, 'electron', 'private-presets.local.json');
const output = path.join(root, 'electron', 'distribution-config.local.json');
const hostConfigFile = path.join(root, 'local-artifacts', 'ota-host.json');
fs.mkdirSync(path.dirname(hostConfigFile), { recursive: true });
const existing = fs.existsSync(hostConfigFile)
  ? JSON.parse(fs.readFileSync(hostConfigFile, 'utf8'))
  : {};
const host = process.env.OTA_HOST || existing.host || '192.168.50.122';
const port = Number(process.env.OTA_PORT || existing.port || 8765);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('OTA_PORT 无效');
const otaUrl = process.env.PACKAGEHUB_OTA_URL || `http://${host}:${port}`;
const url = new URL(otaUrl);
if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash || !['', '/'].includes(url.pathname) || url.search) {
  throw new Error('PACKAGEHUB_OTA_URL 必须为仅含服务器地址和端口的 HTTP(S) 根地址');
}
const privatePresets = fs.existsSync(presetsFile)
  ? JSON.parse(fs.readFileSync(presetsFile, 'utf8'))
  : {};
fs.writeFileSync(output, JSON.stringify({ otaUrl, privatePresets }, null, 2) + '\n');
fs.writeFileSync(hostConfigFile, JSON.stringify({ host, port }, null, 2) + '\n', { mode: 0o600 });
console.log(`已准备分发配置：${url.origin}；预设组数 ${Object.keys(privatePresets).length}`);
