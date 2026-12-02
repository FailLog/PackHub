const { loadPrivatePresets } = require('./private-presets.cjs');

const serverPresets = Object.freeze(loadPrivatePresets().serverPresets);

function validateServer(address) {
  const value = String(address || '').trim();
  const match = /^([A-Za-z0-9.-]+):(\d{1,5})$/.exec(value);
  if (!match || match[1].startsWith('.') || match[1].endsWith('.') || match[1].includes('..') || Number(match[2]) < 1 || Number(match[2]) > 65535) throw new Error('DirServer 必须是主机名或 IP 加端口');
  return value;
}

module.exports = { serverPresets, validateServer };
