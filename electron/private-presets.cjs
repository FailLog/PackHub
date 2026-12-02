const fs = require('node:fs');
const path = require('node:path');

const localFile = process.env.PACKAGEHUB_PRESETS_FILE || (process.defaultApp
  ? path.join(__dirname, 'private-presets.local.json')
  : path.join(path.dirname(process.execPath), 'private-presets.local.json'));
const emptyPresets = Object.freeze({
  clientBuilds: [], overseasClientBuilds: [], resourceBuilds: [], overseasResourceBuilds: [],
  serverPresets: [], launcherPresets: [],
});

function loadPrivatePresets() {
  if (!fs.existsSync(localFile)) return emptyPresets;
  const value = JSON.parse(fs.readFileSync(localFile, 'utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('本机预设配置格式无效');
  for (const key of Object.keys(emptyPresets)) {
    if (value[key] !== undefined && !Array.isArray(value[key])) throw new Error(`本机预设配置 ${key} 必须是数组`);
  }
  return { ...emptyPresets, ...value };
}

module.exports = { loadPrivatePresets };
