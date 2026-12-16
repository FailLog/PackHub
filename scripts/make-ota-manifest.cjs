const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const outputDir = process.env.OTA_OUTPUT_DIR
  ? path.resolve(process.env.OTA_OUTPUT_DIR)
  : path.join(root, 'release', 'portable');
const baseUrl = String(process.env.OTA_BASE_URL || '').trim().replace(/\/$/, '');
const artifact = path.join(outputDir, `PackageLauncher-${pkg.version}.exe`);
if (!fs.existsSync(artifact)) {
  throw new Error(`未找到 Portable 产物：${artifact}，请先运行 npm run pack:portable`);
}
const sha256 = crypto.createHash('sha256').update(fs.readFileSync(artifact)).digest('hex');
const manifest = {
  version: pkg.version,
  url: baseUrl ? `${baseUrl}/${path.basename(artifact)}` : path.basename(artifact),
  sha256,
};
const manifestPath = path.join(outputDir, 'manifest.json');
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ artifact, manifest: manifestPath, ...manifest }, null, 2));
