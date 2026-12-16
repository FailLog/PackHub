const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { createOtaHost, parseOtaAddress } = require('../electron/ota-host.cjs');

test('parses a private OTA server address containing only host and port', () => {
  assert.deepEqual(parseOtaAddress('http://192.168.50.122:8765'), {
    host: '192.168.50.122', port: 8765, origin: 'http://192.168.50.122:8765', manifestUrl: 'http://192.168.50.122:8765/manifest.json', legacyToken: '',
  });
  assert.equal(parseOtaAddress('http://192.168.50.122:8765/' + 'a'.repeat(48) + '/manifest.json').legacyToken, 'a'.repeat(48));
  assert.throws(() => parseOtaAddress('file:///manifest.json'), /地址格式无效/);
  assert.throws(() => parseOtaAddress('http://192.168.50.122:8765/secret/manifest.json'), /地址格式无效/);
});

test('publishes a versioned portable package and a matching SHA-256 manifest', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ota-host-test-'));
  try {
    const source = path.join(root, 'PackageLauncher-1.2.3.exe');
    fs.writeFileSync(source, Buffer.alloc(1024 * 1024, 7));
    const host = createOtaHost({ address: 'http://127.0.0.1:8765', directory: path.join(root, 'published') });
    const result = host.publish(source);
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'published', 'manifest.json'), 'utf8'));
    assert.equal(manifest.version, '1.2.3');
    assert.equal(manifest.url, 'PackageLauncher-1.2.3.exe');
    assert.equal(manifest.sha256, result.sha256);
    assert.equal(fs.statSync(result.path).size, 1024 * 1024);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('serves the published manifest and executable from the server root without a token path', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ota-host-http-test-'));
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const source = path.join(root, 'PackageLauncher-2.0.0.exe');
  fs.writeFileSync(source, Buffer.alloc(1024 * 1024, 9));
  const host = createOtaHost({ address: `http://127.0.0.1:${port}`, directory: path.join(root, 'published') });
  const get = (url) => new Promise((resolve, reject) => {
    const request = http.get(url, { agent: false, timeout: 2000 }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
    });
    request.once('timeout', () => request.destroy(new Error('local OTA request timed out')));
    request.once('error', reject);
  });
  try {
    host.publish(source);
    await host.start();
    const manifestResponse = await get(host.url);
    assert.equal(manifestResponse.status, 200);
    const manifest = JSON.parse(manifestResponse.body.toString('utf8'));
    const packageResponse = await get(new URL(manifest.url, host.url));
    assert.equal(packageResponse.status, 200);
    assert.equal(Number(packageResponse.headers['content-length']), 1024 * 1024);
    const denied = await get(`http://127.0.0.1:${port}/wrong/manifest.json`);
    assert.equal(denied.status, 404);
  } finally { await host.stop(); fs.rmSync(root, { recursive: true, force: true }); }
});
