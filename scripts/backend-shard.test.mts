import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  assignShards,
  parseShard,
  parseTimes,
  testFiles,
  timeKey,
} from "./backend-shard.mts";

const files = ["a", "b", "c", "d", "e", "new"].map(
  (name) => `dist-test/test/integration/${name}.test.js`,
);
const times = new Map([
  ["integration/a.test", 10],
  ["integration/b.test", 8],
  ["integration/c.test", 5],
  ["integration/d.test", 4],
  ["integration/e.test", 3],
]);

await test("every file lands in exactly one shard, one the recorded times do not name included", () => {
  for (const total of [1, 2, 3, 7]) {
    const shards = assignShards(files, times, total);
    assert.equal(shards.length, total);
    assert.deepEqual(shards.flat().sort(), [...files].sort());
  }
});

await test("the shards balance the recorded time instead of the file count", () => {
  const load = (shard: string[]): number =>
    shard.reduce((sum, file) => sum + (times.get(timeKey(file)) ?? 5), 0);
  const [first = [], second = []] = assignShards(files, times, 2);
  assert.ok(
    Math.abs(load(first) - load(second)) <= 3,
    `${load(first)} against ${load(second)}`,
  );
});

await test("the same files give the same shards whatever their order", () => {
  assert.deepEqual(
    assignShards([...files].reverse(), times, 3),
    assignShards(files, times, 3),
  );
});

await test("testFiles finds the nested test files ajs runs and nothing else", () => {
  const folder = mkdtempSync(join(tmpdir(), "backend-shard-"));
  mkdirSync(join(folder, "unit", "deep"), { recursive: true });
  for (const file of [
    "top.test.js",
    "unit/a.test.js",
    "unit/deep/b.spec.js",
    "unit/helper.js",
    "unit/a.test.js.map",
  ]) {
    writeFileSync(join(folder, file), "");
  }
  assert.deepEqual(
    testFiles(folder).map((file) => file.slice(folder.length + 1)),
    ["top.test.js", "unit/a.test.js", "unit/deep/b.spec.js"],
  );
});

await test("parseTimes reads seconds per file and refuses anything else", () => {
  const parsed = parseTimes('{"unit/a.test": 2.5, "unit/b.test": 0}');
  assert.deepEqual(
    [...parsed],
    [
      ["unit/a.test", 2.5],
      ["unit/b.test", 0],
    ],
  );
  assert.equal(parsed.get("constructor"), undefined);
  for (const json of [
    '{"unit/a.test": "slow"}',
    '{"unit/a.test": -1}',
    "[1]",
    "null",
  ]) {
    assert.throws(() => parseTimes(json), json);
  }
});

await test("parseShard takes a 1-based index within the total and refuses the rest", () => {
  assert.deepEqual(parseShard(["2", "2"]), { index: 2, total: 2 });
  for (const args of [
    ["0", "2"],
    ["3", "2"],
    ["1"],
    ["x", "2"],
    ["1.5", "2"],
  ]) {
    assert.equal(parseShard(args), null, args.join(" "));
  }
});
