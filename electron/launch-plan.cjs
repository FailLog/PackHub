const path = require('node:path');

function validateLaunchPlan(value) {
  const count = Number(value?.count);
  const startNumber = Number(value?.startNumber);
  if (!Number.isInteger(count) || count < 1 || count > 8) throw new Error('窗口数量应为 1 到 8');
  if (!Number.isInteger(startNumber) || startNumber < 1 || startNumber > 9999 || startNumber + count > 10000) throw new Error('起始编号应为 1 到 9999');
  if (!Array.isArray(value.accounts) || value.accounts.length > count) throw new Error('所选账号不能多于窗口数量');
  if (value.accounts.some((id) => typeof id !== 'string' || !id) || new Set(value.accounts).size !== value.accounts.length) throw new Error('每个窗口需对应不同的已保存账号');
  if (value.accounts.length && value.accounts.length !== count) throw new Error('选择账号时，账号数量必须等于窗口数量');
  const custom = Boolean(value.custom);
  const width = custom ? Number(value.width) : 0;
  const height = custom ? Number(value.height) : 0;
  if (custom && (!Number.isInteger(width) || !Number.isInteger(height) || width < 640 || width > 7680 || height < 360 || height > 4320)) throw new Error('窗口宽度应为 640-7680，高度应为 360-4320');
  const supported = new Set(['1024x768', '1152x864', '1280x720', '1280x1024', '1440x900', '1600x900', '1920x1080', '2560x1440']);
  if (custom && !supported.has(`${width}x${height}`)) throw new Error('请输入游戏支持的分辨率，例如 1280×720、1600×900 或 1920×1080');
  return { count, startNumber, accounts: [...value.accounts], custom, width, height, separateSaves: Boolean(value.separateSaves) };
}

function windowSlot(workArea, index, count, custom = false, width = 0, height = 0) {
  const columns = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  const slotWidth = Math.floor(workArea.width / columns);
  const slotHeight = Math.floor(workArea.height / rows);
  // The game's own settings and supported-resolution log both use 1280x720.
  // Arbitrary tile dimensions (for example 1216x684) trigger its resolution fallback.
  const defaultWidth = 1280;
  const defaultHeight = 720;
  const targetWidth = custom ? width : defaultWidth;
  const targetHeight = custom ? height : defaultHeight;
  const column = index % columns;
  const row = Math.floor(index / columns);
  return {
    x: Math.max(workArea.x, Math.min(workArea.x + workArea.width - targetWidth, workArea.x + column * slotWidth + Math.floor((slotWidth - targetWidth) / 2))),
    y: Math.max(workArea.y, Math.min(workArea.y + workArea.height - targetHeight, workArea.y + row * slotHeight + Math.floor((slotHeight - targetHeight) / 2))),
    width: targetWidth,
    height: targetHeight
  };
}

function windowLaunchArgs(slot, saveFolder = '') {
  const args = [];
  if (saveFolder) args.push('-SaveToUserDir', `-UserDir=${saveFolder}`);
  return args;
}

function multiLaunchSaveFolder(userData, packageId, number, accountId, separateSaves) {
  if (accountId) return path.join(userData, 'instance-saves', packageId, 'accounts', accountId);
  return separateSaves ? path.join(userData, 'instance-saves', packageId, String(number)) : '';
}

module.exports = { validateLaunchPlan, windowSlot, windowLaunchArgs, multiLaunchSaveFolder };

