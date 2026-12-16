function snapshotTransferHistory(transfers) {
  return transfers.slice(0, 30).map((transfer) => ({
    ...transfer,
    events: Array.isArray(transfer.events)
      ? transfer.events.length > 120 ? [transfer.events[0], ...transfer.events.slice(-119)] : transfer.events
      : [],
  }));
}

function restoreTransferHistory(saved) {
  if (!Array.isArray(saved)) return [];
  return snapshotTransferHistory(saved).map((transfer) => ['running', 'canceling'].includes(transfer.state)
    ? { ...transfer, state: 'interrupted', message: '应用退出时任务仍在运行，记录已中断', finishedAt: new Date().toISOString() }
    : transfer);
}

module.exports = { restoreTransferHistory, snapshotTransferHistory };
