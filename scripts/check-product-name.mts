import { execFileSync } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

/** The test of this script names the retired product name on purpose. */
const SELF = ["scripts/check-product-name.test.mts"];

/** The release generates it from commit titles that name the retired product and cannot be rewritten. */
const CHANGELOG = "CHANGELOG.md";

/** The tracked paths whose text the check scans. */
export function scannedPaths(tracked: string[]): string[] {
  return tracked.filter(
    (path) => path !== "" && path !== CHANGELOG && !SELF.includes(path),
  );
}

/** What splits two words: a run of spaces, or a line break with the comment or quote marker that starts the next line. */
const GAP = String.raw`(?:\s+|\s*\n[ \t]*(?:\*|\/\/+|>|#+)[ \t]*)`;

/** Any spelling of the product name: in any case, with or without `JS`, its words split by a gap or a hyphen. */
const PRODUCT_NAME = new RegExp(
  String.raw`\bantelope(?:(?:${GAP}|-)?js)?(?:${GAP}|-)cloud\b`,
  "gi",
);

/**
 * The spellings that pass: the product name, also in the capitals of a banner,
 * and a lower-case identifier such as the module id.
 */
const ACCEPTED_SPELLING =
  /^(?:AntelopeJS[^-]+Cloud|ANTELOPEJS[^-]+CLOUD|antelope(?:js)?-cloud)$/;

/** A place where a text spells the product name another way. */
export interface RetiredName {
  path: string;
  line: number;
  text: string;
}

/** The README block that `antelopejs-sync` generates from the tooling package, whose text this repository cannot edit. */
const GENERATED_BLOCK =
  /<!-- antelopejs-dms-modules:start -->[\s\S]*?<!-- antelopejs-dms-modules:end -->/g;

/** Every place `content` names the product other than "AntelopeJS Cloud". */
export function findRetiredNames(path: string, content: string): RetiredName[] {
  const scanned = content.replace(GENERATED_BLOCK, (block) =>
    block.replace(/[^\n]/g, " "),
  );
  return [...scanned.matchAll(PRODUCT_NAME)]
    .filter(([text]) => !ACCEPTED_SPELLING.test(text))
    .map((match) => ({
      path,
      line: scanned.slice(0, match.index).split("\n").length,
      text: match[0],
    }));
}

async function trackedText(path: string): Promise<string | null> {
  const stats = await lstat(path).catch(() => null);
  if (!stats?.isFile()) return null;
  return readFile(path, "utf8");
}

async function main(): Promise<void> {
  const paths = scannedPaths(
    execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0"),
  );
  const findings: RetiredName[] = [];
  for (const path of paths) {
    const content = await trackedText(path);
    if (content !== null) findings.push(...findRetiredNames(path, content));
  }
  for (const { path, line, text } of findings) {
    console.error(`${path}:${line}: "${text}" must read "AntelopeJS Cloud"`);
  }
  process.exitCode = findings.length > 0 ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await main();
}
