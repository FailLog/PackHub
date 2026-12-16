const fs = require('node:fs');
const path = require('node:path');

const sectionName = '[/Script/PMGame.PMGameUserSettings]';

function prepareGameWindowSettings(saveFolder, slot) {
  const config = path.join(saveFolder, 'Saved', 'Config', 'WindowsNoEditor', 'GameUserSettings.ini');
  const original = fs.existsSync(config) ? fs.readFileSync(config, 'utf8') : '';
  const newline = original.includes('\r\n') ? '\r\n' : '\n';
  const lines = original ? original.split(/\r?\n/) : [];
  let section = lines.findIndex((line) => line.replace(/^\uFEFF/, '').trim() === sectionName);
  if (section < 0) {
    section = lines.length;
    lines.push(sectionName);
  }
  let end = lines.findIndex((line, index) => index > section && /^\[.+\]$/.test(line.trim()));
  if (end < 0) end = lines.length;
  const body = lines.slice(section + 1, end);
  const values = {
    ResolutionSizeX: slot.width,
    ResolutionSizeY: slot.height,
    LastUserConfirmedResolutionSizeX: slot.width,
    LastUserConfirmedResolutionSizeY: slot.height,
    FullscreenMode: 2,
    LastConfirmedFullscreenMode: 2,
    PreferredFullscreenMode: 2,
    Version: 5,
  };
  for (const [key, value] of Object.entries(values)) {
    const index = body.findIndex((line) => line.startsWith(`${key}=`));
    if (index < 0) body.push(`${key}=${value}`);
    else body[index] = `${key}=${value}`;
  }
  lines.splice(section + 1, end - section - 1, ...body);
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, lines.join(newline).replace(/\r?\n?$/, newline), 'utf8');
  return config;
}

module.exports = { prepareGameWindowSettings };
