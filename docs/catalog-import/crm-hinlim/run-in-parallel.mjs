export async function runInParallel(items, workerCount, runOne) {
  let nextIndex = 0;
  let firstError = null;
  const runWorker = async () => {
    while (!firstError && nextIndex < items.length) {
      const item = items[nextIndex];
      nextIndex += 1;
      try {
        await runOne(item);
      } catch (workerError) {
        firstError ??= workerError;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(workerCount, items.length) }, runWorker));
  if (firstError) throw firstError;
}
