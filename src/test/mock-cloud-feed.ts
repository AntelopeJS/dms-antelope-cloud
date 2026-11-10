/** One SSE frame a mock stream sends. */
export interface MockEvent {
  event: string;
  data: unknown;
  id?: string;
}

/** An item of a feed and its position in it, from 0. */
export interface FeedEntry<T> {
  index: number;
  item: T;
}

/** An append-only list that streams what is appended to whoever reads it. */
export interface MockFeed<T> {
  readonly items: readonly T[];
  push(item: T): void;
  /**
   * The items from `from` on, then each new one, until `signal` aborts or
   * the feed is dropped.
   */
  read(from: number, signal: AbortSignal): AsyncIterable<FeedEntry<T>>;
  /** Ends every open read, as a network drop would. */
  drop(): void;
}

/** A new empty feed. */
export function createFeed<T>(): MockFeed<T> {
  const items: T[] = [];
  const waiters = new Set<() => void>();
  let drops = 0;
  const wake = () => {
    for (const waiter of waiters) waiter();
  };
  const changed = (signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const done = () => {
        waiters.delete(done);
        signal.removeEventListener("abort", done);
        resolve();
      };
      waiters.add(done);
      signal.addEventListener("abort", done, { once: true });
    });
  return {
    items,
    push(item) {
      items.push(item);
      wake();
    },
    async *read(from, signal) {
      const epoch = drops;
      let index = from;
      while (!signal.aborted && drops === epoch) {
        if (index < items.length) {
          yield { index, item: items[index] };
          index += 1;
        } else {
          await changed(signal);
        }
      }
    },
    drop() {
      drops += 1;
      wake();
    },
  };
}
