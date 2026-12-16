const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const root = path.join(__dirname, '..');
const directory = path.resolve(process.env.OTA_OUTPUT_DIR || path.join(root, 'release', 'portable'));
const config = JSON.parse(fs.readFileSync(path.join(root, 'local-artifacts', 'ota-host.json'), 'utf8'));
const host = config.host;
const port = Number(config.port);
const token = config.token;
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('OTA_PORT 无效');
if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host === '0.0.0.0' || !/^[a-f0-9]{48}$/.test(token)) throw new Error('OTA 主机配置无效');

const server = http.createServer((req, res) => {
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
  let pathname;
  try { pathname = new URL(req.url, 'http://localhost').pathname; }
  catch { res.writeHead(400).end(); return; }
  let name = '';
  const prefix = `/${token}/`;
  if (!pathname.startsWith(prefix)) { res.writeHead(404).end(); return; }
  const requested = pathname.slice(prefix.length);
  if (requested === 'manifest.json') name = 'manifest.json';
  else if (/^PackageLauncher-\d+\.\d+\.\d+(?:[-.][A-Za-z0-9.-]+)?\.exe$/.test(requested)) name = requested;
  if (!name) { res.writeHead(404).end(); return; }
  const file = path.join(directory, name);
  let stat;
  try { stat = fs.statSync(file); if (!stat.isFile()) throw new Error('not a file'); }
  catch { res.writeHead(404).end(); return; }
  res.writeHead(200, {
    'Content-Type': name.endsWith('.json') ? 'application/json; charset=utf-8' : 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') res.end();
  else fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
});

server.listen(port, host, () => console.log(`OTA 服务已启动：http://${host}:${port}/<访问密钥>/manifest.json`));
