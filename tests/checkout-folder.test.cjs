const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { checkoutSubpath, checkoutFolder } = require('../electron/checkout-folder.cjs');

test('maps release branches and variants to English folder names', () => {
  assert.equal(checkoutSubpath({ url: 'https://svn.example/D1Build/Branches/BuildVersion/Dist/Development', name: '发布 Dev' }), path.join('Dist', 'Dev'));
  assert.equal(checkoutSubpath({ url: 'https://svn.example/D1Build/Branches/BuildVersion/Dist/Shipping', name: '发布 Shipping' }), path.join('Dist', 'Shipping'));
  assert.equal(checkoutSubpath({ url: 'https://svn.example/D1Build/Branches/BuildVersion/PreDist/Development_I18N', name: '预发布 Dev' }), path.join('PreDist', 'Dev'));
  assert.equal(checkoutSubpath({ url: 'https://svn.example/D1Build/Trunk/BuildVersion/Development', name: '主干 Dev' }), path.join('Trunk', 'Dev'));
});

test('uses an existing branch folder as the selected parent without duplicating it', () => {
  assert.equal(checkoutFolder('D:\\Cala', { url: 'https://svn.example/Branches/BuildVersion/Dist/Development', name: '发布 Dev' }), 'D:\\Cala\\Dist\\Dev');
  assert.equal(checkoutFolder('D:\\Cala\\Dist', { url: 'https://svn.example/Branches/BuildVersion/Dist/Development', name: '发布 Dev' }), 'D:\\Cala\\Dist\\Dev');
  assert.equal(checkoutFolder('D:\\Cala\\Dist\\Dev', { url: 'https://svn.example/Branches/BuildVersion/Dist/Development', name: '发布 Dev' }), 'D:\\Cala\\Dist\\Dev');
});

test('maps overseas branch and variant names without duplicating the selected package path', () => {
  const preset = { url: 'https://svn.example/Branches/BuildVersion/International/Dist_I18N/Development_I18N/WindowsNoEditor', name: '海外 Dev', region: 'overseas' };
  assert.equal(checkoutSubpath(preset), path.join('Dist', 'Dev'));
  assert.equal(checkoutFolder('D:\\Global\\Dist', preset), 'D:\\Global\\Dist\\Dev');
  assert.equal(checkoutFolder('D:\\Global\\Dist\\Dev', preset), 'D:\\Global\\Dist\\Dev');
});

test('keeps English preset folders and avoids Chinese generated directory names', () => {
  assert.equal(checkoutSubpath({ url: 'https://svn.example/custom/WindowsNoEditor', name: '自定义测试包' }), path.join('WindowsNoEditor'));
});
