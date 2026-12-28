import { mock } from "node:test";

const LONG_DELAY_MS = 5_000;
const SPEED = 20;

/**
 * Fires each `setTimeout` of 5 s or more 20 times sooner during the tests of
 * the suite, those of the module and of the test host alike. Shorter ones,
 * such as the limits a test sets, keep their delay.
 */
export function withHastenedTimers(): void {
  beforeEach(() => {
    const { setTimeout: wait } = globalThis;
    mock.method(globalThis, "setTimeout", (run: () => void, ms = 0) =>
      wait(run, ms >= LONG_DELAY_MS ? ms / SPEED : ms),
    );
  });
  afterEach(() => mock.restoreAll());
}
