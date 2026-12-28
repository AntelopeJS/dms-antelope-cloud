import type { ActiveConnection } from "./current";

/**
 * Runs `read`, or joins the one still in flight for the same stored
 * connection and the same `ids`. The connection names the tenant, its project
 * and its sealed token, so a tenant never joins the read of another, nor one
 * from before it changed project or signed in again. A failure reaches every
 * request that joined, and no later one.
 */
export type ShareRead<T> = (
  connection: ActiveConnection,
  read: () => Promise<T>,
  ...ids: readonly string[]
) => Promise<T>;

const IN_FLIGHT: { clear(): void }[] = [];

/** The reads of one kind that requests share while they overlap. Nothing outlives its read. */
export function sharedReads<T>(): ShareRead<T> {
  const inFlight = new Map<string, Promise<T>>();
  IN_FLIGHT.push(inFlight);
  return (connection, read, ...ids) => {
    const key = JSON.stringify([connection, ids]);
    const pending = inFlight.get(key);
    if (pending) return pending;
    const started = read().finally(() => {
      if (inFlight.get(key) === started) inFlight.delete(key);
    });
    inFlight.set(key, started);
    return started;
  };
}

/**
 * Makes the next request of every shared read start a new one, since what a
 * read in flight answers may be from before a change. The requests that wait
 * on it still get its answer.
 */
export function dropReadsInFlight(): void {
  for (const reads of IN_FLIGHT) reads.clear();
}
