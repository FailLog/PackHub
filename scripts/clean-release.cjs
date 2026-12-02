const fs = require('node:fs');
const path = require('node:path');

fs.rmSync(path.join(__dirname, '..', 'release', 'builder-debug.yml'), { force: true });
const localFile = path.join(__dirname, '..', 'electron', 'private-presets.local.json');
const portableFile = path.join(__dirname, '..', 'release', 'win-unpacked', 'private-presets.local.json');
if (fs.existsSync(localFile)) fs.copyFileSync(localFile, portableFile);
