function createAutoUpdater({ candidates, check, update, onError, onState = () => {}, concurrency = Number.POSITIVE_INFINITY, setIntervalFn = setInterval, clearIntervalFn = clearInterval }) {
  let timer = null;
  let cycle = null;
  let canceled = new Set();
  let waiting = [];

  function run() {
    if (cycle) return cycle;
    canceled = new Set();
    cycle = Promise.resolve().then(async () => {
      waiting = [];
      const immediate = [];
      await Promise.all(candidates().filter((item) => !item.busy).map(async (item) => {
        try {
          const result = await check(item.id);
          const latest = candidates().find((entry) => entry.id === item.id);
          if (latest?.autoUpdate && !latest.busy && !canceled.has(item.id) && result?.available && !result.cleanupRequired) {
            if (latest.bypassQueue) {
              immediate.push(Promise.resolve().then(async () => {
                try {
                  const current = candidates().find((entry) => entry.id === item.id);
                  if (!current?.autoUpdate || current.busy || canceled.has(item.id)) return;
                  onState(item.id, 'started');
                  await update(item.id);
                } catch (error) { onError(error, item); }
                finally { onState(item.id, 'finished'); }
              }));
            } else {
              waiting.push(latest);
              onState(item.id, 'queued');
            }
          }
        } catch (error) { onError(error, item); }
      }));
      waiting.sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
      const workers = Math.min(waiting.length, Math.max(1, concurrency));
      await Promise.all(Array.from({ length: workers }, async () => {
        while (waiting.length) {
          const item = waiting.shift();
          try {
            const latest = candidates().find((entry) => entry.id === item.id);
            if (!latest?.autoUpdate || latest.busy || canceled.has(item.id)) continue;
            onState(item.id, 'started');
            await update(item.id);
          } catch (error) { onError(error, item); }
          finally { onState(item.id, 'finished'); }
        }
      }));
      await Promise.all(immediate);
    }).finally(() => { cycle = null; });
    return cycle;
  }

  function start(intervalMs, { runImmediately = true } = {}) {
    if (timer !== null) return;
    timer = setIntervalFn(() => { void run(); }, intervalMs);
    if (runImmediately) void run();
  }

  function stop() {
    if (timer === null) return;
    clearIntervalFn(timer);
    timer = null;
  }

  function cancel(id) {
    if (!cycle) return false;
    canceled.add(id);
    onState(id, 'canceled');
    return true;
  }

  function reorder(sourceId, targetId, after = false) {
    const sourceIndex = waiting.findIndex((item) => item.id === sourceId);
    const targetIndex = waiting.findIndex((item) => item.id === targetId);
    if (sourceIndex < 0 || targetIndex < 0 || sourceId === targetId) return [];
    const [item] = waiting.splice(sourceIndex, 1);
    waiting.splice(waiting.findIndex((entry) => entry.id === targetId) + Number(Boolean(after)), 0, item);
    return waiting.map((entry) => entry.id);
  }

  function prioritize(ids) {
    const selected = new Set(ids || []);
    const picked = waiting.filter((item) => selected.has(item.id));
    waiting.splice(0, waiting.length, ...picked, ...waiting.filter((item) => !selected.has(item.id)));
    return picked.map((item) => item.id);
  }

  function sortByPriority() {
    const ranks = new Map(candidates().map((item) => [item.id, item.priority ?? 0]));
    waiting.sort((a, b) => (ranks.get(a.id) ?? 0) - (ranks.get(b.id) ?? 0));
    return waiting.map((item) => item.id);
  }

  return { run, start, stop, cancel, reorder, prioritize, sortByPriority, get order() { return waiting.map((item) => item.id); } };
}

module.exports = { createAutoUpdater };
