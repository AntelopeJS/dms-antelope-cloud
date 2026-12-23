import { copyFile, mkdtemp, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "./command";
import type { WorkTree } from "./repository";

/** How a file differs from the version it is compared with. */
type ChangeKind = "added" | "modified" | "deleted";

/** A file that differs between two snapshots of the project. */
export type ChangedFile = {
  readonly kind: ChangeKind;
  /** Path from the repository root, with forward slashes. */
  readonly path: string;
  /** Lines added, or `null` for a binary file. */
  readonly additions: number | null;
  /** Lines deleted, or `null` for a binary file. */
  readonly deletions: number | null;
};

/** How many files and lines a list of changes touches. */
export type ChangeTotals = {
  readonly files: number;
  readonly additions: number;
  readonly deletions: number;
};

const KINDS: ReadonlyMap<string, ChangeKind> = new Map([
  ["A", "added"],
  ["D", "deleted"],
]);
const BINARY_COUNT = "-";
const RAW_PREFIX = ":";
const DIFF_OPTIONS = [
  "--raw",
  "--numstat",
  "--no-abbrev",
  "--no-renames",
  "--no-ext-diff",
  "--no-textconv",
  "-z",
];

function lineCount(raw: string | undefined): number | null {
  return raw === undefined || raw === BINARY_COUNT ? null : Number(raw);
}

/**
 * Reads the `-z` output of `git diff --raw --numstat --no-renames`: for each
 * file a `:<modes> <objects> <status>` field and its path, then for each file
 * a `<additions>\t<deletions>\t<path>` field. Answers one entry per path, in
 * git's order.
 */
function parseChangedFiles(output: string): ChangedFile[] {
  const statuses = new Map<string, string>();
  const counts = new Map<string, readonly [string, string]>();
  const fields = output.split("\0").values();
  for (const field of fields) {
    if (field.startsWith(RAW_PREFIX)) {
      statuses.set(fields.next().value ?? "", field.slice(-1));
      continue;
    }
    const [additions = "", deletions = "", ...path] = field.split("\t");
    if (path.length > 0) counts.set(path.join("\t"), [additions, deletions]);
  }
  return [...statuses].map(([path, status]) => {
    const [additions, deletions] = counts.get(path) ?? [];
    return {
      kind: KINDS.get(status) ?? "modified",
      path,
      additions: lineCount(additions),
      deletions: lineCount(deletions),
    };
  });
}

/** The number of files and the lines a list of changes adds and deletes. */
export function changeTotals(files: readonly ChangedFile[]): ChangeTotals {
  return files.reduce(
    (totals, file) => ({
      files: totals.files + 1,
      additions: totals.additions + (file.additions ?? 0),
      deletions: totals.deletions + (file.deletions ?? 0),
    }),
    { files: 0, additions: 0, deletions: 0 },
  );
}

async function diffFiles(
  repository: string,
  range: readonly string[],
  env?: Readonly<Record<string, string>>,
): Promise<ChangedFile[]> {
  return parseChangedFiles(
    await git(repository, ["diff", ...DIFF_OPTIONS, ...range], { env }),
  );
}

/** The files that differ between two commits or trees. */
export function filesBetween(
  repository: string,
  from: string,
  to: string,
): Promise<ChangedFile[]> {
  return diffFiles(repository, [from, to]);
}

/**
 * Copies the user's `index` to `copy` with its modification time, read before
 * the copy so that it is never newer than the content: git then takes the
 * stat data of the index entries, judges which ones are racily clean as it
 * would on the user's index, and hashes only the files that changed. Reads
 * the user's index and never writes it. Copies nothing when there is no index
 * to read, and git then hashes every file.
 */
async function copyIndex(index: string, copy: string): Promise<void> {
  const stats = await stat(index).catch(() => null);
  if (stats === null) return;
  await copyFile(index, copy);
  await utimes(copy, stats.atime, stats.mtime);
}

/**
 * The files of the working copy, tracked and untracked but not ignored, that
 * differ from `base`. Reads them through an index of its own: a copy of the
 * user's index reset to HEAD (an empty one for a branch with no commit), so
 * the user's index is never touched.
 */
export async function workingCopyFiles(
  workTree: WorkTree,
  base: string,
): Promise<ChangedFile[]> {
  const { path, head } = workTree;
  const folder = await mkdtemp(join(tmpdir(), "antelope-cloud-index-"));
  try {
    const index = join(folder, "index");
    const env = { GIT_INDEX_FILE: index };
    if (head) {
      await copyIndex(workTree.index, index);
      await git(path, ["read-tree", "--reset", head], { env });
    } else {
      await git(path, ["read-tree", "--empty"], { env });
    }
    await git(path, ["add", "--all"], { env });
    return await diffFiles(path, ["--cached", base], env);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
