function shouldQueueDownload(item) {
  return item?.kind !== 'resource';
}

function createDownloadQueue(concurrency = 2) {
  const waiting = [];
  let active = 0;
  let pauses = 0;

  // Lower values run first. Manual prioritization assigns negative values;
  // saved package order supplies the normal update priorities.
  function pump() {
    while (!pauses && active < concurrency && waiting.length) {
      waiting.sort((a, b) => a.priority - b.priority);
      const task = waiting.shift();
      task.state = 'running';
      active++;
      let result;
      try { result = task.start(); }
      catch (error) { result = { success: false, message: error.message }; }
      Promise.resolve(result).then(
        (value) => { task.state = 'done'; active--; pump(); task.finish(value); },
        (error) => { task.state = 'done'; active--; pump(); task.finish({ success: false, message: error.message }); }
      );
    }
  }

  function pause() { pauses++; }
  function resume() { if (pauses > 0 && --pauses === 0) pump(); }

  function enqueue(start, key = null, priority = 0) {
    let finish;
    const completion = new Promise((resolve) => { finish = resolve; });
    const task = {
      key, start, finish, completion, priority, state: 'queued',
      cancel() {
        if (task.state !== 'queued') return false;
        waiting.splice(waiting.indexOf(task), 1);
        task.state = 'canceled';
        finish({ success: false, canceled: true, message: '排队任务已取消' });
        return true;
      },
    };
    waiting.push(task);
    pump();
    return task;
  }

  // Move the requested keys to the front, preserving the order supplied by
  // the caller. Tasks already running are never reordered.
  function prioritize(keys) {
    const wanted = new Set((Array.isArray(keys) ? keys : []).filter((key) => key !== null && key !== undefined));
    if (!wanted.size) return [];
    const picked = waiting.filter((task) => wanted.has(task.key));
    if (!picked.length) return [];
    const rank = new Map([...wanted].map((key, index) => [key, index]));
    picked.sort((a, b) => rank.get(a.key) - rank.get(b.key));
    const front = Math.min(-999, ...waiting.map((task) => task.priority)) - picked.length;
    picked.forEach((task, index) => { task.priority = front + index; });
    waiting.sort((a, b) => a.priority - b.priority);
    return picked.map((task) => task.key);
  }

  function reorder(sourceKey, targetKey, after = false) {
    const ordered = waiting.sort((a, b) => a.priority - b.priority);
    const sourceIndex = ordered.findIndex((task) => task.key === sourceKey);
    if (sourceIndex < 0 || !ordered.some((task) => task.key === targetKey) || sourceKey === targetKey) return [];
    const [source] = ordered.splice(sourceIndex, 1);
    const targetIndex = ordered.findIndex((task) => task.key === targetKey);
    ordered.splice(targetIndex + Number(Boolean(after)), 0, source);
    ordered.forEach((task, index) => { task.priority = -1000 + index; });
    return ordered.map((task) => task.key);
  }

  function sortByKeys(keys) {
    const ranks = new Map(keys.map((key, index) => [key, index]));
    waiting.sort((a, b) => (ranks.get(a.key) ?? Number.MAX_SAFE_INTEGER) - (ranks.get(b.key) ?? Number.MAX_SAFE_INTEGER));
    waiting.forEach((task) => { task.priority = (ranks.get(task.key) ?? keys.length) + 1; });
    return waiting.map((task) => task.key);
  }

  return { enqueue, prioritize, reorder, sortByKeys, pause, resume, get entries() { return waiting.sort((a, b) => a.priority - b.priority).map(({ key, priority }) => ({ key, priority })); }, get order() { return waiting.sort((a, b) => a.priority - b.priority).map((task) => task.key); }, get active() { return active; }, get waiting() { return waiting.length; } };
}

module.exports = { createDownloadQueue, shouldQueueDownload };
