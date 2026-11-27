import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { testTimeouts } from "@antelopejs/tooling-configs/vitest";
import { z } from "zod";

/** The folder `antelopeJs.test` runs, as `src/test/tsconfig.json` compiles it. */
const TEST_FOLDER = "dist-test/test";

/** The files `ajs module test` runs from its test folder. */
const TEST_FILE = /\.(test|spec)\.(js|ts)$/;

/** Seconds each backend test file took, keyed by its path under `src/test` without the extension. */
const TIMES_FILE = new URL("backend-shard-times.json", import.meta.url);

/** Seconds a test file took in a recorded run, keyed by its path under `src/test` without the extension. */
export type RecordedTimes = ReadonlyMap<string, number>;

const TIMES_SCHEMA = z.record(z.string(), z.number().finite().nonnegative());

/** The recorded times in `json`; throws when it is not an object of seconds per test file. */
export function parseTimes(json: string): RecordedTimes {
  return new Map(Object.entries(TIMES_SCHEMA.parse(JSON.parse(json))));
}

interface Shard {
  load: number;
  files: string[];
}

/** The key of a compiled test file in the recorded times: `integration/logs.test` for `dist-test/test/integration/logs.test.js`. */
export function timeKey(file: string): string {
  return relative(TEST_FOLDER, file).replace(/\.(js|ts)$/, "");
}

/** Every test file `ajs module test` runs from `folder`, sorted. */
export function testFiles(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((entry) => TEST_FILE.test(entry))
    .map((entry) => join(folder, entry))
    .sort();
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0
    ? 1
    : (sorted[Math.floor((sorted.length - 1) / 2)] ?? 1);
}

/**
 * Splits `files` into `total` shards of about equal recorded time: the longest
 * file first, each to the shard with the least time so far. A file the
 * recorded times do not name counts the median time, so it still runs. Every
 * file lands in exactly one shard, and the same input gives the same shards.
 */
export function assignShards(
  files: readonly string[],
  times: RecordedTimes,
  total: number,
): string[][] {
  const fallback = median([...times.values()]);
  const weight = (file: string): number => times.get(timeKey(file)) ?? fallback;
  const shards = Array.from({ length: total }, (): Shard => ({
    load: 0,
    files: [],
  }));
  const order = [...files].sort(
    (a, b) => weight(b) - weight(a) || a.localeCompare(b),
  );
  for (const file of order) {
    const lightest = shards.reduce((best, shard) =>
      shard.load < best.load ? shard : best,
    );
    lightest.load += weight(file);
    lightest.files.push(file);
  }
  return shards.map((shard) => shard.files.sort());
}

/** The 1-based shard `index` of `total`, from `<index> <total>`; null when they are not whole numbers with 1 ≤ index ≤ total. */
export function parseShard(
  args: readonly string[],
): { index: number; total: number } | null {
  const [index, total] = args.map(Number);
  if (
    index === undefined ||
    total === undefined ||
    !Number.isInteger(index) ||
    !Number.isInteger(total)
  )
    return null;
  return index >= 1 && index <= total ? { index, total } : null;
}

function main(argv: readonly string[]): number {
  const list = argv.includes("--list");
  const shard = parseShard(argv.filter((arg) => arg !== "--list"));
  if (shard === null) {
    console.error(
      "usage: node scripts/backend-shard.mts <index> <total> [--list], with 1 ≤ index ≤ total",
    );
    return 2;
  }
  const times = parseTimes(readFileSync(TIMES_FILE, "utf8"));
  const files =
    assignShards(testFiles(TEST_FOLDER), times, shard.total)[shard.index - 1] ??
    [];
  if (files.length === 0) {
    console.error(
      `shard ${shard.index}/${shard.total} has no test file: build the tests with pnpm build:test first`,
    );
    return 1;
  }
  if (list) {
    console.log(files.join("\n"));
    return 0;
  }
  const run = spawnSync(
    "pnpm",
    [
      "exec",
      "ajs",
      "module",
      "test",
      ".",
      "--timeout",
      String(testTimeouts.testTimeout),
      ...files.flatMap((file) => ["-f", file]),
    ],
    {
      stdio: "inherit",
    },
  );
  return run.status ?? 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = main(process.argv.slice(2));
}
