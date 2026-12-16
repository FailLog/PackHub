const { loadPrivatePresets } = require('./private-presets.cjs');

const normalizeSvnUrl = (url) => String(url || '').trim().replace(/%[0-9a-fA-F]{2}/g, (escape) => {
  const character = String.fromCharCode(Number.parseInt(escape.slice(1), 16));
  return /[A-Za-z0-9._~-]/.test(character) ? character : escape.toUpperCase();
}).replace(/\/+$/, '');

const builtInPresets = () => {
  const { clientBuilds, overseasClientBuilds } = loadPrivatePresets();
  return [
    ...clientBuilds.map(([category, variant, url], index) => ({
      id: `catalog-${index + 1}`, name: `${category} ${variant}`, category, region: 'cn',
      url: normalizeSvnUrl(url), folder: '', executable: 'WindowsNoEditor\\Calabiyau.exe',
      envUser: 'PACKAGE_USERNAME', envPassword: 'PACKAGE_PASSWORD',
    })),
    ...overseasClientBuilds.map(([category, variant, url], index) => ({
      id: `overseas-catalog-${index + 1}`, name: `${category} ${variant}`, category, region: 'overseas',
      url: normalizeSvnUrl(url), folder: '', executable: 'WindowsNoEditor\\Strinova.exe',
      envUser: 'PACKAGE_USERNAME', envPassword: 'PACKAGE_PASSWORD',
    })),
  ];
};

const builtInResourcePresets = () => {
  const { resourceBuilds, overseasResourceBuilds } = loadPrivatePresets();
  return [
    ...resourceBuilds.map(([category, resourceType, label, url], index) => ({
      id: `resource-catalog-${index + 1}`, kind: 'resource', resourceType,
      name: `${category} ${label}`, category, region: 'cn', url: normalizeSvnUrl(new URL(url).href), folder: '', executable: '',
    })),
    ...overseasResourceBuilds.map(([category, resourceType, label, url], index) => ({
      id: `resource-catalog-overseas-${index + 1}`, kind: 'resource', resourceType,
      name: `${category} ${label}`, category, region: 'overseas', url: normalizeSvnUrl(new URL(url).href), folder: '', executable: '',
    })),
  ];
};

function packageFromSvnUrl(value, presets = []) {
  let url;
  try { url = new URL(normalizeSvnUrl(value)); } catch { return null; }
  const exact = presets.find((preset) => normalizeSvnUrl(preset.url).toLowerCase() === normalizeSvnUrl(value).toLowerCase());
  const segments = url.pathname.split('/').filter(Boolean).map((segment) => {
    try { return decodeURIComponent(segment); } catch { return segment; }
  });
  const lower = segments.map((segment) => segment.toLowerCase());
  const overseasPath = lower.some((part) => part === 'international' || /_i18n$/.test(part));
  if (exact) return { name: exact.name, category: exact.category, region: overseasPath || exact.region === 'overseas' ? 'overseas' : 'cn', executable: exact.executable || '' };
  const build = lower.indexOf('buildversion');
  if (build < 0) return null;

  const tail = lower.slice(build + 1);
  const branch = ['predistexp', 'predist', 'dist'].find((part) => tail.some((segment) => segment === part || segment === `${part}_i18n`));
  const trunk = lower.includes('trunk') || tail.some((segment) => segment === 'trunk' || segment === 'trunk_i18n');
  const gameplay = tail.find((part) => /^gameplay\d+$/i.test(part));
  let category;
  if (tail.includes('international') && tail.includes('i18n_trunk')) category = '[SC]CE嘉年华版本';
  else if (gameplay === 'gameplay03' && tail.includes('development_week')) category = '[SC]周版本';
  else if (branch === 'predistexp') category = '体验服';
  else if (branch === 'predist') category = '预发布';
  else if (branch === 'dist') category = '发布';
  else if (gameplay) category = `开发分支${gameplay.replace('gameplay', '')}`;
  else if (trunk) category = '主干';
  else return null;

  const variant = category === '[SC]周版本' ? 'Dev' : tail.includes('development_week') ? '周版本' : tail.some((part) => /^shipping(?:_i18n)?$/.test(part)) ? 'Shipping' : tail.some((part) => /^development(?:_i18n)?$/.test(part)) ? 'Dev' : '';
  if (!variant) return null;
  return { name: `${category} ${variant}`, category, region: overseasPath ? 'overseas' : 'cn', executable: '' };
}

function resourceFromSvnUrl(value, presets = []) {
  const url = normalizeSvnUrl(value).toLowerCase();
  if (!url) return null;
  const match = presets.find((preset) => preset.kind === 'resource' && normalizeSvnUrl(preset.url).toLowerCase() === url);
  return match ? { name: match.name, category: match.category, region: match.region, resourceType: match.resourceType } : null;
}

module.exports = { builtInPresets, builtInResourcePresets, normalizeSvnUrl, packageFromSvnUrl, resourceFromSvnUrl };
