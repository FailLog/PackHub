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
  if (exact) return { name: exact.name, category: exact.category, executable: exact.executable || '' };
  const segments = url.pathname.split('/').filter(Boolean).map((segment) => {
    try { return decodeURIComponent(segment); } catch { return segment; }
  });
  const lower = segments.map((segment) => segment.toLowerCase());
  const build = lower.indexOf('buildversion');
  if (build < 0) return null;

  const tail = lower.slice(build + 1);
  const branch = ['predistexp', 'predist', 'dist'].find((part) => tail.includes(part));
  const trunk = lower.includes('trunk') || tail.includes('trunk');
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

  const variant = category === '[SC]周版本' ? 'Dev' : tail.includes('development_week') ? '周版本' : tail.includes('shipping') ? 'Shipping' : tail.includes('development') ? 'Dev' : '';
  if (!variant) return null;
  return { name: `${category} ${variant}`, category, executable: '' };
}

module.exports = { builtInPresets, builtInResourcePresets, normalizeSvnUrl, packageFromSvnUrl };
