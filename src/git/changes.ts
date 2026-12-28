import {
  type ChangedFile,
  type ChangeTotals,
  changeTotals,
  workingCopyFiles,
} from "./changed-files";
import { firstErrorLine, git, GitError } from "./command";
import type { PublishJob } from "./publish-job";
import {
  isEnvironmentBranch,
  releaseTagOf,
  tagRef,
  type WorkBranch,
  workBranch,
} from "./refs";
import {
  detachedHead,
  noOrigin,
  noPublishTarget,
  nothingToPublish,
  onEnvironmentBranch,
  publishRunning,
  type Refusal,
  unreadableWorkingCopy,
  unresolvedConflicts,
} from "./refusal";
import {
  originObject,
  type Release,
  type RepositorySnapshot,
  readRepository,
} from "./repository";
import {
  type Environment,
  environmentsNamed,
  listEnvironments,
  publishedReleases,
  publishTargets,
  type VersionRef,
  versionRef,
} from "./versions";

/** What the Changes page shows: what is unpublished, and whether it can be published. */
export type ChangesSummary = {
  readonly ready: boolean;
  /** Why the project cannot be published now, set when `ready` is false. */
  readonly refusal: Refusal | null;
  /** The branch HEAD names, `develop`. */
  readonly branch: string | null;
  /** The latest version origin holds, `null` before the first one. */
  readonly since: VersionRef | null;
  /** The latest version made here after `since` whose tag origin does not hold, as after a refused push. */
  readonly pending: VersionRef | null;
  /** The working copy's files that differ from `since`, or from the empty tree before the first version; none when git cannot read them. */
  readonly files: readonly ChangedFile[];
  readonly totals: ChangeTotals;
  /** The version the next publish pushes: `pending` again, or a new one. */
  readonly nextVersion: { readonly number: number; readonly tag: string };
  /** The environments a publish may move, `null` when the read left them out: `refusal` then does not say that there are none. */
  readonly environments: readonly Environment[] | null;
  /** The latest publish of this process. */
  readonly job: PublishJob | null;
};

/** Whether the repository lets a publish run, and on which branch. */
export type RepositoryCheck =
  | { readonly kind: "refused"; readonly refusal: Refusal }
  | { readonly kind: "ready"; readonly branch: WorkBranch };

/** The working copy against the latest version origin holds. */
export type Unpublished = {
  /** The latest version origin holds as this repository has it. */
  readonly since: Release | null;
  /** The latest version after `since` whose tag origin does not hold. */
  readonly pending: Release | null;
  /** The working copy's files that differ from `since`; none when git cannot read them. */
  readonly files: readonly ChangedFile[];
  /** Why the working copy cannot be committed as it is, `null` when it can. */
  readonly refusal: Refusal | null;
};

/**
 * The version the next publish pushes: the pending version again (`retry`),
 * or a `new` one numbered past every release tag, local or on origin.
 */
export type NextVersion =
  | { readonly kind: "retry"; readonly release: Release }
  | { readonly kind: "new"; readonly number: number };

/**
 * Checks what the repository itself must hold for a publish: an origin that
 * answers, and HEAD on a branch other than an environment one.
 */
export function checkRepository(snapshot: RepositorySnapshot): RepositoryCheck {
  const { origin, branch } = snapshot;
  if (origin.kind === "missing") {
    return {
      kind: "refused",
      refusal: noOrigin(
        "This repository has no origin remote. Add the remote AntelopeJS Cloud builds from as origin.",
      ),
    };
  }
  if (origin.kind === "unreachable") {
    return {
      kind: "refused",
      refusal: noOrigin(
        `origin (${origin.url}) did not answer: ${origin.reason}`,
      ),
    };
  }
  if (branch === null) return { kind: "refused", refusal: detachedHead() };
  if (isEnvironmentBranch(branch)) {
    return { kind: "refused", refusal: onEnvironmentBranch(branch) };
  }
  return { kind: "ready", branch: workBranch(branch) };
}

/**
 * Why the repository itself keeps a publish from running, or `null`. Reads
 * no file of the working copy.
 */
export async function readRepositoryRefusal(
  path: string,
): Promise<Refusal | null> {
  const read = await readRepository(path, "recent");
  if (read.kind === "refused") return read.refusal;
  const check = checkRepository(read.snapshot);
  return check.kind === "refused" ? check.refusal : null;
}

type ReleaseStanding = Pick<Unpublished, "since" | "pending">;

/**
 * The latest published version, as {@link publishedReleases} counts them, and
 * the latest local version after it whose tag origin lacks. Without an answer
 * from origin, no version is pending.
 */
function releaseStanding(snapshot: RepositorySnapshot): ReleaseStanding {
  const since = publishedReleases(snapshot)[0] ?? null;
  const { origin, releases } = snapshot;
  if (origin.kind !== "reachable") return { since, pending: null };
  const pending =
    releases.find(
      (release) =>
        release.number > (since?.number ?? 0) &&
        originObject(origin, tagRef(release.tag)) === undefined,
    ) ?? null;
  return { since, pending };
}

/** The working copy's files that differ from the latest version origin holds. */
export async function readUnpublished(
  snapshot: RepositorySnapshot,
): Promise<Unpublished> {
  const { since, pending } = releaseStanding(snapshot);
  try {
    const [files, unmerged] = await Promise.all([
      workingCopyFiles(snapshot, since?.commit ?? snapshot.emptyTree),
      git(snapshot.path, ["ls-files", "--unmerged"]),
    ]);
    const refusal = unmerged === "" ? null : unresolvedConflicts();
    return { since, pending, files, refusal };
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    const reason = firstErrorLine(error.output.stderr);
    const refusal = unreadableWorkingCopy(reason);
    return { since, pending, files: [], refusal };
  }
}

/** The working copy's files that differ from HEAD: what a publish commits. */
export async function readUncommitted(
  snapshot: RepositorySnapshot,
  unpublished: Unpublished,
): Promise<readonly ChangedFile[]> {
  const { head, emptyTree } = snapshot;
  if (head === (unpublished.since?.commit ?? null)) return unpublished.files;
  return workingCopyFiles(snapshot, head ?? emptyTree);
}

/**
 * The version the next publish pushes. A pending version goes again only
 * while HEAD is its commit and nothing is left to commit, not even a merge
 * that keeps every file as HEAD has it; once HEAD moved, a
 * new version takes HEAD, and the pending tag stays as it is.
 */
export async function readNextVersion(
  snapshot: RepositorySnapshot,
  unpublished: Unpublished,
): Promise<NextVersion> {
  const { pending } = unpublished;
  if (
    pending !== null &&
    unpublished.refusal === null &&
    !snapshot.isMerging &&
    pending.commit === snapshot.head &&
    (await readUncommitted(snapshot, unpublished)).length === 0
  ) {
    return { kind: "retry", release: pending };
  }
  return { kind: "new", number: snapshot.highestReleaseNumber + 1 };
}

/** Whether the working copy is clean, no merge waits for its commit and HEAD is the latest published version's commit. */
export function isPublished(
  snapshot: RepositorySnapshot,
  unpublished: Unpublished,
): boolean {
  return (
    !snapshot.isMerging &&
    unpublished.files.length === 0 &&
    snapshot.head === (unpublished.since?.commit ?? null)
  );
}

function nextVersionRef(next: NextVersion): ChangesSummary["nextVersion"] {
  const number = next.kind === "retry" ? next.release.number : next.number;
  return { number, tag: releaseTagOf(number) };
}

function firstRefusal(
  snapshot: RepositorySnapshot,
  unpublished: Unpublished,
  job: PublishJob | null,
): Refusal | null {
  const check = checkRepository(snapshot);
  if (check.kind === "refused") return check.refusal;
  if (job?.status === "running") return publishRunning();
  if (unpublished.refusal !== null) return unpublished.refusal;
  if (isPublished(snapshot, unpublished)) return nothingToPublish();
  return null;
}

function targetsAmong(
  environments: readonly Environment[],
  targets: readonly string[] | null | undefined,
): Environment[] | null {
  if (targets === null) return null;
  return targets === undefined
    ? publishTargets(environments)
    : environmentsNamed(environments, targets);
}

/**
 * Reads the project's unpublished changes and whether a publish may run.
 * Answers for a folder that is not a repository too, with its refusal.
 *
 * @param targets The names of the environments a publish may move, first the
 *   one the form proposes, read while the repository is. When it resolves to
 *   `undefined`, the repository's own environment branches decide; `null`
 *   leaves the environments out.
 */
export async function readChanges(
  path: string,
  job: PublishJob | null,
  targets: Promise<readonly string[] | null | undefined> = Promise.resolve(
    undefined,
  ),
): Promise<ChangesSummary> {
  const [read, names] = await Promise.all([
    readRepository(path, "recent"),
    targets,
  ]);
  if (read.kind === "refused") {
    return {
      ready: false,
      refusal: read.refusal,
      branch: null,
      since: null,
      pending: null,
      files: [],
      totals: changeTotals([]),
      nextVersion: nextVersionRef({ kind: "new", number: 1 }),
      environments: targetsAmong([], names),
      job,
    };
  }
  const { snapshot } = read;
  const unpublished = await readUnpublished(snapshot);
  const environments = targetsAmong(listEnvironments(snapshot), names);
  const refusal =
    firstRefusal(snapshot, unpublished, job) ??
    (environments?.length === 0 ? noPublishTarget() : null);
  const { since, pending, files } = unpublished;
  return {
    ready: refusal === null,
    refusal,
    branch: snapshot.branch,
    since: since ? versionRef(since) : null,
    pending: pending ? versionRef(pending) : null,
    files,
    totals: changeTotals(files),
    nextVersion: nextVersionRef(await readNextVersion(snapshot, unpublished)),
    environments,
    job,
  };
}
