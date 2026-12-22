export function createReadSingleFlight(capacity = 100) {
  const pending = new Map<string, Promise<unknown>>();
  return {
    async read<T>(key: string, operation: () => Promise<T>): Promise<T> {
      const existing = pending.get(key);
      if (existing) return existing as Promise<T>;
      if (pending.size >= capacity) return operation();
      const result = Promise.resolve().then(operation);
      pending.set(key, result);
      try {
        return await result;
      } finally {
        if (pending.get(key) === result) pending.delete(key);
      }
    },
    invalidate() { pending.clear(); }
  };
}
