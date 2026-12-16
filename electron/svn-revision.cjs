function rollbackArgs(revision, folder) {
  const value = String(revision ?? '').trim();
  if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647) {
    throw new Error('请输入有效的 SVN 修订号（正整数）');
  }
  return ['--non-interactive', 'update', '-r', value, '--', folder];
}

module.exports = { rollbackArgs };
