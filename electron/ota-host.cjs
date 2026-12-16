const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');

function parseOtaAddress(value) {
  const url = new URL(value);
  const legacyToken = url.pathname.match(/^\/([a-f0-9]{48})\/manifest\.json$/i)?.[1] || '';
  const legacyTokenPath = Boolean(legacyToken);
  if (!['http:', 'https:'].includes(url.protocol) || !['', '/'].includes(url.pathname) && !legacyTokenPath || url.username || url.password || url.search || url.hash) {
    throw new Error('内网 OTA 地址格式无效');
  }
  if (url.protocol !== 'http:') throw new Error('内置 OTA 主机直接监听仅支持 HTTP；HTTPS 地址需由公司内网代理转发');
  return { host: url.hostname, port: Number(url.port || 80), origin: url.origin, manifestUrl: `${url.origin}/manifest.json`, legacyToken };
}

function createOtaHost({ address, directory }) {
  const endpoint = parseOtaAddress(address);
  let server = null;
  let status = 'stopped';
  const manifestPath = path.join(directory, 'manifest.json');
  const serverUrl = endpoint.manifestUrl;

  function start() {
    if (server) return Promise.resolve({ status, url: serverUrl });
    fs.mkdirSync(directory, { recursive: true });
    const instance = http.createServer((req, res) => {
      if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
      let requested;
      try { requested = new URL(req.url, endpoint.origin).pathname; } catch { res.writeHead(400).end(); return; }
      const legacyPrefix = endpoint.legacyToken ? `/${endpoint.legacyToken}` : '';
      const relative = legacyPrefix && requested.startsWith(`${legacyPrefix}/`) ? requested.slice(legacyPrefix.length) : requested;
      if (relative !== '/manifest.json' && !/^\/PackageLauncher-\d+\.\d+\.\d+(?:[-.][A-Za-z0-9.-]+)?\.exe$/.test(relative)) { res.writeHead(404).end(); return; }
      const name = path.basename(relative);
      const file = path.join(directory, name);
      let stat;
      try { stat = fs.statSync(file); if (!stat.isFile()) throw new Error('not a file'); } catch { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': name.endsWith('.json') ? 'application/json; charset=utf-8' : 'application/octet-stream', 'Content-Length': stat.size, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      if (req.method === 'HEAD') res.end(); else fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    });
    return new Promise((resolve, reject) => {
      instance.once('error', (error) => { status = 'error'; reject(error); });
      instance.listen(endpoint.port, endpoint.host, () => { server = instance; status = 'running'; resolve({ status, url: serverUrl }); });
    });
  }

  function stop() {
    if (!server) { status = 'stopped'; return Promise.resolve(); }
    const instance = server; server = null; status = 'stopped';
    return new Promise((resolve, reject) => instance.close((error) => error ? reject(error) : resolve()));
  }

  function publish(source) {
    const name = path.basename(source);
    const version = name.match(/^PackageLauncher-(\d+\.\d+\.\d+(?:[-.][A-Za-z0-9.-]+)?)\.exe$/)?.[1];
    if (!version) throw new Error('文件名需为 PackageLauncher-主.次.修订.exe');
    const bytes = fs.readFileSync(source);
    if (bytes.length < 1024 * 1024) throw new Error('更新包文件过小，已取消发布');
    fs.mkdirSync(directory, { recursive: true });
    const target = path.join(directory, name);
    const temporary = `${target}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temporary, bytes, { mode: 0o600 });
    fs.renameSync(temporary, target);
    const manifest = { version, url: name, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
    const manifestTemp = `${manifestPath}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(manifestTemp, JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(manifestTemp, manifestPath);
    return { version, sha256: manifest.sha256, path: target };
  }

  return { start, stop, publish, get status() { return status; }, get url() { return serverUrl; }, get address() { return endpoint.origin; }, get directory() { return directory; } };
}

module.exports = { createOtaHost, parseOtaAddress };
