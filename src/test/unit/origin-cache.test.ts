import assert from "node:assert/strict";
import { OriginCache, type OriginState } from "../../git/repository";

const MAX_AGE_MS = 30_000;
const PAGE_WAIT_MS = 10_000;
const PATH = "/projects/shop";
const URL_A = "https://git.example.test/shop.git";
const URL_B = "https://git.example.test/shop-moved.git";

/** A cache on a clock the test moves, and a listing that counts its calls. */
function setup() {
  let now = 1_000_000;
  let calls = 0;
  const cache = new OriginCache(MAX_AGE_MS, () => now);
  const list = (): Promise<OriginState> => {
    calls += 1;
    const listing = calls;
    return Promise.resolve({
      kind: "reachable",
      url: URL_A,
      refs: new Map([["refs/heads/develop", `listing ${listing}`]]),
    });
  };
  return {
    cache,
    list,
    calls: () => calls,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

async function develop(state: Promise<OriginState>): Promise<string> {
  const answer = await state;
  return answer.kind === "reachable"
    ? (answer.refs.get("refs/heads/develop") ?? "")
    : answer.kind;
}

/** A listing that answers only when the test calls `answer` or `fail`, and counts its starts. */
function heldListing() {
  let started = 0;
  let settle:
    | { answer: (state: OriginState) => void; fail: (error: Error) => void }
    | undefined;
  return {
    list: (): Promise<OriginState> =>
      new Promise((answer, fail) => {
        started += 1;
        settle = { answer, fail };
      }),
    started: () => started,
    answer: (state: OriginState) => settle?.answer(state),
    fail: () => settle?.fail(new Error("git crashed")),
  };
}

describe("Origin cache", () => {
  it("lists origin once for reads within 30 s, and again after", async () => {
    const { cache, list, calls, advance } = setup();

    const first = await develop(cache.read(PATH, URL_A, list));
    advance(MAX_AGE_MS - 1);
    const within = await develop(cache.read(PATH, URL_A, list));
    advance(1);
    const after = await develop(cache.read(PATH, URL_A, list));

    assert.deepEqual(
      [first, within, after],
      ["listing 1", "listing 1", "listing 2"],
    );
    assert.equal(calls(), 2);
  });

  it("lists origin again once its URL changes", async () => {
    const { cache, list, calls } = setup();

    await cache.read(PATH, URL_A, list);
    await cache.read(PATH, URL_B, list);

    assert.equal(calls(), 2);
  });

  it("keeps one listing per repository", async () => {
    const { cache, list, calls } = setup();

    await cache.read(PATH, URL_A, list);
    await cache.read("/projects/blog", URL_A, list);
    await cache.read(PATH, URL_A, list);

    assert.equal(calls(), 2);
  });

  it("lists origin again after the repository's listing is forgotten", async () => {
    const { cache, list, calls } = setup();

    await cache.read(PATH, URL_A, list);
    cache.forget(PATH);
    const again = await develop(cache.read(PATH, URL_A, list));

    assert.equal(again, "listing 2");
    assert.equal(calls(), 2);
  });

  it("lists origin on refresh even within 30 s, and later reads reuse that listing", async () => {
    const { cache, list, calls } = setup();

    await cache.read(PATH, URL_A, list);
    const fresh = await develop(cache.refresh(PATH, URL_A, list));
    const reused = await develop(cache.read(PATH, URL_A, list));

    assert.deepEqual([fresh, reused], ["listing 2", "listing 2"]);
    assert.equal(calls(), 2);
  });

  it("lists origin again at once after a listing it did not answer", async () => {
    const { cache, list } = setup();
    const unreachable = (): Promise<OriginState> =>
      Promise.resolve({
        kind: "unreachable",
        url: URL_A,
        reason: "Connection refused",
      });

    const down = await develop(cache.read(PATH, URL_A, unreachable));
    const back = await develop(cache.read(PATH, URL_A, list));

    assert.deepEqual([down, back], ["unreachable", "listing 1"]);
  });

  it("answers unreachable while a listing runs past 10 s, joins it whatever its age, and reuses its answer for 30 s after it arrived", async () => {
    const { cache, list, calls, advance } = setup();
    const held = heldListing();
    const read = (from = held.list) => develop(cache.read(PATH, URL_A, from));

    const first = develop(cache.read(PATH, URL_A, held.list));
    advance(PAGE_WAIT_MS);
    const seen = [await read()];
    advance(25_000);
    seen.push(await read());
    advance(5_000);
    held.answer(await list());
    seen.push(await first, await read());
    advance(MAX_AGE_MS - 1);
    seen.push(await read(list));
    advance(1);
    seen.push(await read(list));

    assert.equal(
      seen.join(", "),
      "unreachable, unreachable, listing 1, listing 1, listing 1, listing 2",
    );
    assert.deepEqual([held.started(), calls()], [1, 2]);
  });

  it("answers unreachable once a publish's listing has run for 10 s, which the publish still waits for", async () => {
    const { cache, list, advance } = setup();
    const held = heldListing();

    const publish = cache.refresh(PATH, URL_A, held.list);
    advance(PAGE_WAIT_MS);
    const page = await develop(cache.read(PATH, URL_A, held.list));
    held.answer(await list());

    assert.deepEqual(
      [page, await develop(publish)],
      ["unreachable", "listing 1"],
    );
    assert.equal(held.started(), 1);
  });

  it("leaves no unhandled rejection when a listing fails after its reads stopped waiting", async () => {
    const { cache, advance } = setup();
    const held = heldListing();
    let unhandled = 0;
    const record = (): void => {
      unhandled += 1;
    };
    process.on("unhandledRejection", record);

    cache.refresh(PATH, URL_A, held.list).catch(() => undefined);
    advance(PAGE_WAIT_MS);
    const page = await develop(cache.read(PATH, URL_A, held.list));
    held.fail();
    await new Promise(setImmediate);
    process.off("unhandledRejection", record);

    assert.deepEqual([page, unhandled], ["unreachable", 0]);
  });

  it("shares one listing between reads that come while it runs", async () => {
    const { cache, list, calls } = setup();

    const answers = await Promise.all([
      develop(cache.read(PATH, URL_A, list)),
      develop(cache.read(PATH, URL_A, list)),
    ]);

    assert.deepEqual(answers, ["listing 1", "listing 1"]);
    assert.equal(calls(), 1);
  });
});
