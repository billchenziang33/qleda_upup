export function createPendingJsonReads(capacity = 100) {
  const pending = new Map<string, Promise<unknown>>();
  return {
    async read<T>(key: string, operation: () => Promise<T>): Promise<T> {
      let promise = pending.get(key) as Promise<T> | undefined;
      if (!promise) {
        if (pending.size >= capacity) return operation();
        promise = Promise.resolve().then(operation);
        pending.set(key, promise);
      }
      try {
        const value = await promise;
        // JSON responses previously came from independent fetches; keep objects independent.
        return JSON.parse(JSON.stringify(value)) as T;
      } finally {
        if (pending.get(key) === promise) pending.delete(key);
      }
    },
    invalidate() { pending.clear(); }
  };
}
