const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSettings, settingsPatch, applyRuntimeSettings } = require('../electron/app-settings.cjs');

test('migrates minute intervals without losing startup or appearance preferences', () => {
  const settings = normalizeSettings({ startupCheck: false, updateIntervalMinutes: 37, theme: 'dark', closeToTray: true });
  assert.equal(settings.updateIntervalSeconds, 2220);
  assert.equal(settings.autoCheck, true);
  assert.equal(settings.startupCheck, false);
  assert.equal(settings.theme, 'dark');
  assert.equal(settings.closeToTray, true);
});

test('saves custom seconds and partial changes without resetting other settings', () => {
  const before = normalizeSettings({ updateIntervalSeconds: 47, theme: 'dark', launchAtLogin: true });
  const next = settingsPatch(before, { autoCheck: false });
  assert.equal(next.updateIntervalSeconds, 47);
  assert.equal(next.theme, 'dark');
  assert.equal(next.launchAtLogin, true);
  assert.equal(next.autoCheck, false);
  assert.equal(settingsPatch(next, { updateIntervalSeconds: '93' }).updateIntervalSeconds, 93);
});

test('rejects invalid intervals instead of silently replacing them', () => {
  for (const value of ['', 0, -1, 1.5, 'abc', 86401]) {
    assert.throws(() => settingsPatch(normalizeSettings(), { updateIntervalSeconds: value }), /间隔/);
  }
  assert.throws(() => settingsPatch(normalizeSettings(), { theme: 'invalid' }), /主题/);
});

test('missing or malformed stored settings recover to usable defaults', () => {
  for (const value of [undefined, null, false, [], 'invalid']) {
    const settings = normalizeSettings(value);
    assert.equal(settings.updateIntervalSeconds, 600);
    assert.equal(settings.theme, 'system');
  }
});

function runtime() {
  const actions = [];
  return {
    actions,
    nativeTheme: { themeSource: 'system' },
    setLoginItemSettings: (value) => actions.push(['login', value.openAtLogin]),
    autoUpdater: {
      start: (ms, options) => actions.push(['start', ms, options.runImmediately]),
      stop: () => actions.push(['stop']),
      run: () => { actions.push(['run']); return Promise.resolve(); },
    },
  };
}

test('appearance saves do not restart the package timer or run another update', () => {
  const environment = runtime();
  const previous = normalizeSettings({ updateIntervalSeconds: 47 });
  applyRuntimeSettings({ ...environment, previous, settings: { ...previous, theme: 'dark' } });
  assert.equal(environment.nativeTheme.themeSource, 'dark');
  assert.deepEqual(environment.actions, []);
});

test('startup check can be off while periodic updates remain enabled', () => {
  const environment = runtime();
  applyRuntimeSettings({ ...environment, startup: true, settings: normalizeSettings({ startupCheck: false, updateIntervalSeconds: 47 }) });
  assert.deepEqual(environment.actions, [['login', false], ['stop'], ['start', 47000, false]]);
});

test('enabling periodic updates starts immediately and disabling stops future ticks', () => {
  const environment = runtime();
  const previous = normalizeSettings({ autoCheck: false, updateIntervalSeconds: 93 });
  const settings = { ...previous, autoCheck: true };
  applyRuntimeSettings({ ...environment, previous, settings });
  assert.deepEqual(environment.actions, [['stop'], ['start', 93000, true]]);
  environment.actions.length = 0;
  applyRuntimeSettings({ ...environment, previous: settings, settings: previous });
  assert.deepEqual(environment.actions, [['stop']]);
});

test('a one-time startup check works independently of the periodic setting', () => {
  const environment = runtime();
  applyRuntimeSettings({ ...environment, startup: true, settings: normalizeSettings({ autoCheck: false, startupCheck: true }) });
  assert.deepEqual(environment.actions, [['login', false], ['stop'], ['run']]);
});
