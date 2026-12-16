const path = require('node:path');
const fs = require('node:fs');
const { loadPrivatePresets } = require('./private-presets.cjs');

const launcherPresets = Object.freeze(loadPrivatePresets().launcherPresets);

function launcherPresetFor(exe) {
  const key = path.normalize(exe || '').toLowerCase();
  return launcherPresets.find((item) => path.normalize(item.launcherExe).toLowerCase() === key);
}

function resolveOfficialGamePath(profile) {
  const executable = profile.region === 'overseas' ? 'Strinova.exe' : 'Calabiyau.exe';
  // GamePath is the currently selected build. It may point to an SVN or quick-sync package.
  // Only the known installation directory can be offered as an official build.
  if (profile.officialGamePath && fs.existsSync(path.join(profile.officialGamePath, executable))) return profile.officialGamePath;
  // PackageHub keeps the launcher's original config before its first switch.
  // This is the installation path even if the live GamePath now points at an SVN build.
  try {
    const backup = path.join(path.dirname(profile.launcherExe), 'config.ini.packagehub.bak');
    const original = fs.readFileSync(backup, 'utf8').match(/^\s*GamePath\s*=\s*(.+?)\s*$/im)?.[1];
    const installRoot = path.resolve(path.dirname(profile.launcherExe)).toLowerCase() + path.sep;
    if (original && path.resolve(original).toLowerCase().startsWith(installRoot) && fs.existsSync(path.join(original, executable))) return original;
  } catch {}
  return '';
}

function localLauncherProfile(profile, exists = fs.existsSync) {
  if (!profile.launcherExe || exists(profile.launcherExe)) return profile;
  return { ...profile, launcherExe: '', officialGamePath: '' };
}

function addLauncherPresets(data, createId, resolveGamePath = resolveOfficialGamePath) {
  if (data.launcherPresetVersion >= 5) return false;
  const existing = new Map(data.launchers.map((item) => [path.normalize(item.launcherExe || '').toLowerCase(), item]));
  for (const preset of launcherPresets) {
    const key = path.normalize(preset.launcherExe).toLowerCase();
    const profile = existing.get(key);
    if (profile) {
      // Re-evaluate legacy GamePath-derived values, including paths saved by older releases.
      profile.officialGamePath = resolveGamePath(preset);
      continue;
    }
    if (!data.launcherPresetVersion) data.launchers.push({ id: createId(), ...preset, launcherExe: fs.existsSync(preset.launcherExe) ? preset.launcherExe : '', officialGamePath: fs.existsSync(preset.launcherExe) ? resolveGamePath(preset) : '', packageId: '', pathOnly: true });
  }
  data.launcherPresetVersion = 5;
  return true;
}

module.exports = { launcherPresets, launcherPresetFor, addLauncherPresets, resolveOfficialGamePath, localLauncherProfile };
