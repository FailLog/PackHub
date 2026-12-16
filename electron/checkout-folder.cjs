const path = require('node:path');

function decodedSegments(preset) {
  try { return new URL(preset.url).pathname.split('/').filter(Boolean).map((part) => decodeURIComponent(part)); }
  catch { return []; }
}

function checkoutSubpath(preset) {
  const segments = decodedSegments(preset);
  const lower = segments.map((part) => part.toLowerCase());
  const build = lower.indexOf('buildversion');
  const tail = build >= 0 ? segments.slice(build + 1) : segments;
  const tailLower = tail.map((part) => part.toLowerCase());
  let branch = '';
  if (tailLower.includes('i18n_trunk')) branch = path.join('International', 'I18N_Trunk');
  else if (tailLower.some((part) => /^trunk(?:_i18n)?$/.test(part)) || lower.includes('trunk')) branch = 'Trunk';
  else if (tailLower.some((part) => /^predistexp(?:_i18n)?$/.test(part))) branch = 'PreDistExp';
  else if (tailLower.some((part) => /^predist(?:_i18n)?$/.test(part))) branch = 'PreDist';
  else if (tailLower.some((part) => /^dist(?:_i18n)?$/.test(part))) branch = 'Dist';
  else {
    const gameplay = tail.find((part) => /^gameplay\d+$/i.test(part));
    if (gameplay) branch = path.join('Development', gameplay);
    else {
      const asciiLeaf = [...segments].reverse().find((part) => /^[A-Za-z0-9._-]+$/.test(part));
      branch = asciiLeaf || `Package-${require('node:crypto').createHash('sha1').update(String(preset.url || '')).digest('hex').slice(0, 8)}`;
    }
  }
  const leaf = /^windowsnoeditor$/i.test(segments.at(-1) || '') ? segments.at(-2) || '' : segments.at(-1) || '';
  let variant = '';
  if (branch.toLowerCase() === 'windowsnoeditor') variant = '';
  else if (/^development(?:_i18n)?$/i.test(leaf)) variant = 'Dev';
  else if (/^development_week$/i.test(leaf)) variant = 'Dev_Week';
  else if (/^shipping(?:_i18n)?$/i.test(leaf)) variant = 'Shipping';
  else if (/^test(?:_i18n)?$/i.test(leaf)) variant = 'Test';
  else if (/^[A-Za-z0-9._-]+$/.test(leaf) && !/^windowsnoeditor$/i.test(leaf)) variant = leaf;
  else {
    const nameVariant = String(preset.name || '').split(/\s+/).at(-1);
    if (/^[A-Za-z][A-Za-z0-9._-]*$/.test(nameVariant || '')) variant = nameVariant;
  }
  return path.join(branch, variant).split(path.sep).filter(Boolean).join(path.sep);
}

function checkoutFolder(parent, preset) {
  const root = path.resolve(String(parent || ''));
  const parts = checkoutSubpath(preset).split(path.sep).filter(Boolean);
  const parentParts = root.split(path.sep).filter(Boolean);
  let matched = 0;
  for (let length = Math.min(parts.length, parentParts.length); length > 0; length--) {
    if (parts.slice(0, length).every((part, index) => parentParts.at(-length + index)?.toLowerCase() === part.toLowerCase())) { matched = length; break; }
  }
  return path.join(root, ...parts.slice(matched));
}

function resourceCheckoutFolder(parent, preset) {
  const name = String(preset.name || '').replace(/[\\/:*?"<>|]/g, '_').replace(/[. ]+$/, '').trim();
  if (!name) throw new Error('资源预设名称不能作为本地目录名');
  return path.join(path.resolve(String(parent || '')), preset.region === 'overseas' ? 'Overseas' : 'CN', name);
}

module.exports = { checkoutSubpath, checkoutFolder, resourceCheckoutFolder };
