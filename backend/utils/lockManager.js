const lockQueues = new Map();

export async function withRoomLock(lockKey, task) {
  const previous = lockQueues.get(lockKey) || Promise.resolve();
  let releaseCurrent;
  const current = new Promise((resolve) => {
    releaseCurrent = resolve;
  });

  const queued = previous.then(() => current);
  lockQueues.set(lockKey, queued);

  await previous;
  try {
    return await task();
  } finally {
    releaseCurrent();
    if (lockQueues.get(lockKey) === queued) {
      lockQueues.delete(lockKey);
    }
  }
}
