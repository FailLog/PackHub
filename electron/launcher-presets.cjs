const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { readLauncherConfig } = require('./launcher-config.cjs');
const { loadPrivatePresets } = require('./private-presets.cjs');

const launcherPresets = Object.freeze(loadPrivatePresets().launcherPresets);

function launcherPresetFor(exe) {
  const key = path.normalize(exe || '').toLowerCase();
  return launcherPresets.find((item) => path.normalize(item.launcherExe).toLowerCase() === key);
}

function resolveOfficialGamePath(profile) {
  const executable = profile.region === 'overseas' ? 'Strinova.exe' : 'Calabiyau.exe';
  if (profile.officialGamePath && fs.existsSync(path.join(profile.officialGamePath, executable))) return profile.officialGamePath;
  try {
    const savedRoot = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const current = readLauncherConfig({ launcherExe: profile.launcherExe, region: profile.region, savedRoot }).gamePath;
    if (current && fs.existsSync(path.join(current, executable))) return current;
  } catch {}
  return profile.officialGamePath || '';
}

function addLauncherPresets(data, createId, resolveGamePath = resolveOfficialGamePath) {
  if (data.launcherPresetVersion >= 4) return false;
  const existing = new Map(data.launchers.map((item) => [path.normalize(item.launcherExe || '').toLowerCase(), item]));
  for (const preset of launcherPresets) {
    const key = path.normalize(preset.launcherExe).toLowerCase();
    const profile = existing.get(key);
    if (profile) {
      if (!profile.packageId) profile.officialGamePath = resolveGamePath({ ...preset, ...profile, officialGamePath: profile.officialGamePath || preset.officialGamePath });
      else if (!profile.officialGamePath) profile.officialGamePath = preset.officialGamePath;
      continue;
    }
    if (!data.launcherPresetVersion) data.launchers.push({ id: createId(), ...preset, officialGamePath: resolveGamePath(preset), packageId: '', pathOnly: true });
  }
  data.launcherPresetVersion = 4;
  return true;
}

module.exports = { launcherPresets, launcherPresetFor, addLauncherPresets, resolveOfficialGamePath };
