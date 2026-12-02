function createAutoUpdater({ candidates, check, update, onError, onState = () => {}, concurrency = Number.POSITIVE_INFINITY, setIntervalFn = setInterval, clearIntervalFn = clearInterval }) {
  let timer = null;
  let cycle = null;
  let canceled = new Set();

  function run() {
    if (cycle) return cycle;
    canceled = new Set();
    cycle = Promise.resolve().then(async () => {
      const waiting = [];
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

  return { run, start, stop, cancel };
}

module.exports = { createAutoUpdater };
