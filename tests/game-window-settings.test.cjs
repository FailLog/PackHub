const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { prepareGameWindowSettings } = require('../electron/game-window-settings.cjs');

test('multi-launch keeps the selected window size when the game reapplies saved settings', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'package-window-settings-'));
  try {
    const config = path.join(root, 'Saved', 'Config', 'WindowsNoEditor', 'GameUserSettings.ini');
    fs.mkdirSync(path.dirname(config), { recursive: true });
    fs.writeFileSync(config, [
      '[/Script/PMGame.PMGameUserSettings]',
      'ResolutionSizeX=1920',
      'ResolutionSizeY=1080',
      'LastUserConfirmedResolutionSizeX=1920',
      'LastUserConfirmedResolutionSizeY=1080',
      'FullscreenMode=1',
      'LastConfirmedFullscreenMode=1',
      'PreferredFullscreenMode=1',
      'PMFrameRateLimit=120.000000',
      '',
      '[ScalabilityGroups]',
      'sg.TextureQuality=2',
      ''
    ].join('\r\n'));
    prepareGameWindowSettings(root, { width: 1216, height: 684 });
    const updated = fs.readFileSync(config, 'utf8');
    for (const key of ['ResolutionSizeX=1216', 'ResolutionSizeY=684', 'LastUserConfirmedResolutionSizeX=1216', 'LastUserConfirmedResolutionSizeY=684', 'FullscreenMode=2', 'LastConfirmedFullscreenMode=2', 'PreferredFullscreenMode=2']) {
      assert.match(updated, new RegExp(`^${key}$`, 'm'));
    }
    assert.match(updated, /PMFrameRateLimit=120\.000000/);
    assert.match(updated, /sg\.TextureQuality=2/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('first multi-launch creates a persistent windowed configuration', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'package-window-settings-'));
  try {
    const config = prepareGameWindowSettings(root, { width: 960, height: 540 });
    const saved = fs.readFileSync(config, 'utf8');
    assert.match(saved, /\[\/Script\/PMGame\.PMGameUserSettings\]/);
    assert.match(saved, /^ResolutionSizeX=960$/m);
    assert.match(saved, /^FullscreenMode=2$/m);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
