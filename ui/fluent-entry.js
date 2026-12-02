import '@fluentui/web-components/button.js';
import '@fluentui/web-components/switch.js';
import { setTheme } from '@fluentui/web-components/theme/set-theme.js';
import { webLightTheme, webDarkTheme } from '@fluentui/tokens';

let currentTheme;
window.applyFluentTheme = (mode) => {
  if (mode === currentTheme) return;
  currentTheme = mode;
  setTheme({
  ...(mode === 'dark' ? webDarkTheme : webLightTheme),
  colorBrandBackground: '#cd4b25',
  colorBrandBackgroundHover: '#b43b1c',
  colorBrandBackgroundPressed: '#982f17',
  colorNeutralForegroundOnBrand: '#ffffff',
  colorCompoundBrandForeground1: '#b43b1c',
  colorCompoundBrandForeground1Hover: '#982f17',
  colorCompoundBrandStroke: '#cd4b25',
  colorCompoundBrandStrokeHover: '#b43b1c',
  colorCompoundBrandBackground: '#cd4b25',
  colorCompoundBrandBackgroundHover: '#b43b1c',
  borderRadiusMedium: '8px'
  });
};
window.applyFluentTheme('light');
