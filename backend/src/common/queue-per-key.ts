/**
 * Runs tasks with the same key one after another; different keys run together.
 * Kept in memory, like the rate limits: we run one server.
 */
export class QueuePerKey {
  private readonly tails = new Map<string, Promise<unknown>>();

  async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const before = this.tails.get(key) ?? Promise.resolve();
    const result = before.then(task);
    const tail = result.catch(() => {}); // one failure must not block the next task
    this.tails.set(key, tail);
    try {
      return await result;
    } finally {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }
}
