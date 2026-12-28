import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { type ReaderAccess, whileAllowed } from "../../logs/access";

const INTERVAL_MS = 1;

/** How many checks it took to end a response whose checks give `answers`, then `held`. */
async function checksUntilOver(
  answers: readonly ReaderAccess[],
): Promise<number> {
  let checks = 0;
  const signal = whileAllowed(
    new AbortController().signal,
    async () => answers[checks++] ?? "held",
    INTERVAL_MS,
  );
  await once(signal, "abort");
  return checks;
}

describe("whileAllowed", () => {
  it("ends at the first check that finds the access gone", async () => {
    assert.equal(await checksUntilOver(["held", "held", "gone"]), 3);
  });

  it("goes on through three checks in a row the database did not answer, and counts from zero after one it did", async () => {
    const outage: ReaderAccess[] = ["unknown", "unknown", "unknown", "held"];

    assert.equal(await checksUntilOver([...outage, ...outage, "gone"]), 9);
  });

  it("ends at the fourth check in a row the database did not answer", async () => {
    assert.equal(
      await checksUntilOver(["unknown", "unknown", "unknown", "unknown"]),
      4,
    );
  });

  it("ends with the browser, and checks nothing from then on", async () => {
    const browser = new AbortController();
    let checks = 0;
    const signal = whileAllowed(
      browser.signal,
      async () => {
        checks += 1;
        return "held";
      },
      INTERVAL_MS,
    );
    while (checks === 0) await sleep(INTERVAL_MS);

    browser.abort();
    const atLeaving = checks;
    await sleep(INTERVAL_MS * 30);

    assert.deepEqual([signal.aborted, checks], [true, atLeaving]);
  });
});
