function normalizeSettings(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) value = {};
  const legacySeconds = Number(value.updateIntervalMinutes) * 60;
  const seconds = Number(value.updateIntervalSeconds ?? (legacySeconds || 600));
  return {
    startupCheck: value.startupCheck !== false,
    autoCheck: value.autoCheck !== false,
    updateIntervalSeconds: Number.isInteger(seconds) && seconds >= 1 && seconds <= 86400 ? seconds : 600,
    theme: ['system', 'light', 'dark'].includes(value.theme) ? value.theme : 'system',
    closeToTray: Boolean(value.closeToTray),
    launchAtLogin: Boolean(value.launchAtLogin),
  };
}

function settingsPatch(current, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('设置格式无效');
  if ('updateIntervalSeconds' in value) {
    const seconds = Number(value.updateIntervalSeconds);
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 86400) throw new Error('检查间隔请输入 1 至 86400 的整数秒');
  }
  if ('theme' in value && !['system', 'light', 'dark'].includes(value.theme)) throw new Error('请选择有效的应用主题');
  for (const key of ['startupCheck', 'autoCheck', 'closeToTray', 'launchAtLogin']) {
    if (key in value && typeof value[key] !== 'boolean') throw new Error('开关设置格式无效');
  }
  return normalizeSettings({ ...current, ...value });
}

function applyRuntimeSettings({ settings, previous, startup = false, nativeTheme, setLoginItemSettings, autoUpdater }) {
  if (!previous || previous.theme !== settings.theme) nativeTheme.themeSource = settings.theme;
  if (!previous || previous.launchAtLogin !== settings.launchAtLogin) setLoginItemSettings({ openAtLogin: settings.launchAtLogin });
  if (!previous || previous.autoCheck !== settings.autoCheck || previous.updateIntervalSeconds !== settings.updateIntervalSeconds) {
    autoUpdater.stop();
    if (settings.autoCheck) autoUpdater.start(settings.updateIntervalSeconds * 1000, { runImmediately: startup ? settings.startupCheck : true });
  }
  if (startup && settings.startupCheck && !settings.autoCheck) void autoUpdater.run();
}

module.exports = { normalizeSettings, settingsPatch, applyRuntimeSettings };
