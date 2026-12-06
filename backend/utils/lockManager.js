const lockQueues = new Map();

export async function withRoomLock(lockKey, task) {
  const enqueuedAt = performance.now();
  const previous = lockQueues.get(lockKey) || Promise.resolve();
  let releaseCurrent;
  const current = new Promise((resolve) => {
    releaseCurrent = resolve;
  });

  const queued = previous.then(() => current);
  lockQueues.set(lockKey, queued);

  await previous;
  const lockWaitMs = Math.max(0, Number((performance.now() - enqueuedAt).toFixed(2)));
  try {
    return await task(lockWaitMs);
  } finally {
    releaseCurrent();
    if (lockQueues.get(lockKey) === queued) {
      lockQueues.delete(lockKey);
    }
  }
}
