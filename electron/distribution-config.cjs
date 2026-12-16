const fs = require('node:fs');
const path = require('node:path');

function distributionConfig() {
  const file = path.join(__dirname, 'distribution-config.local.json');
  if (!fs.existsSync(file)) return {};
  const { otaRole: _legacyRole, ...defaults } = JSON.parse(fs.readFileSync(file, 'utf8'));
  return defaults;
}

module.exports = { distributionConfig };
