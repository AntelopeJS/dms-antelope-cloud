const last = new Map<string, Promise<unknown>>();

function ignore(): void {}

/** Whether a run holds `turn`, or waits for it. */
export function isTurnTaken(turn: string): boolean {
  return last.has(turn);
}

/**
 * Runs `run` once every run asked for before it in the same `turn` has
 * ended, in this server process.
 */
export async function inTurn<T>(
  turn: string,
  run: () => Promise<T>,
): Promise<T> {
  const running = (last.get(turn) ?? Promise.resolve()).then(run);
  const ended = running.then(ignore, ignore);
  last.set(turn, ended);
  try {
    return await running;
  } finally {
    if (last.get(turn) === ended) last.delete(turn);
  }
}
