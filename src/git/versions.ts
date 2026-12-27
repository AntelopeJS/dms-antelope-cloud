import { type ChangedFile, filesBetween } from "./changed-files";
import { git } from "./command";
import {
  branchOfRef,
  branchRef,
  environmentBranch,
  environmentOfBranch,
  tagRef,
} from "./refs";
import {
  type Release,
  type RepositorySnapshot,
  originObject,
} from "./repository";

/** An `env/<name>` branch: what AntelopeJS Cloud builds for that environment. */
export type Environment = {
  /** The environment's name, `preview`. */
  readonly name: string;
  /** Its branch, `env/preview`. */
  readonly branch: string;
  /** The commit the branch points to on origin, else locally; `null` when it does not exist yet. */
  readonly commit: string | null;
  /** The version whose tagged commit is `commit`, if any. */
  readonly version: number | null;
};

/** A version as its tag names it. */
export type VersionRef = {
  readonly number: number;
  readonly tag: string;
  readonly name: string;
};

/** A published version, as the Versions page lists it. */
export type VersionSummary = VersionRef & {
  /** The tagged commit. */
  readonly commit: string;
  /** The subject of the tagged commit. */
  readonly message: string;
  /** Who tagged the version. */
  readonly author: { readonly name: string; readonly email: string };
  /** When the version was tagged, ISO 8601. */
  readonly publishedAt: string;
  /** The environments whose branch points to `commit`. */
  readonly environments: readonly string[];
};

/** A commit between two versions. */
type VersionCommit = {
  readonly sha: string;
  readonly subject: string;
  readonly author: string;
  /** The author date, ISO 8601. */
  readonly date: string;
};

/** A published version, with what changed since the version before it. */
export type VersionDetail = VersionSummary & {
  /** The tag message after its subject, `""` when there is none. */
  readonly releaseNotes: string;
  readonly previous: VersionRef | null;
  /** The files changed since the previous version, or since the empty tree for the first one. */
  readonly files: readonly ChangedFile[];
  /** The commits since the previous version, newest first. */
  readonly commits: readonly VersionCommit[];
};

/** The environment a publish targets when the repository has none yet. */
const FIRST_ENVIRONMENT = "preview";

/** The environment that receives promoted versions only, never a publish. */
const PROMOTED_ONLY_ENVIRONMENT = "production";

/** Where an environment sits in the usual path of a version; others follow by name. */
const STAGES = ["preview", "staging", PROMOTED_ONLY_ENVIRONMENT];

const COMMIT_FIELDS = ["%H", "%s", "%an", "%aI"];

function stageRank(name: string): number {
  const rank = STAGES.indexOf(name);
  return rank === -1 ? STAGES.length : rank;
}

function compareEnvironments(a: string, b: string): number {
  return stageRank(a) - stageRank(b) || a.localeCompare(b);
}

function originEnvironmentNames(snapshot: RepositorySnapshot): string[] {
  if (snapshot.origin.kind !== "reachable") return [];
  return [...snapshot.origin.refs.keys()].flatMap((ref) => {
    const branch = branchOfRef(ref);
    const name = branch === null ? null : environmentOfBranch(branch);
    return name === null ? [] : [name];
  });
}

/**
 * Every environment branch of the repository, local or on origin, with the
 * commit origin holds for it (else the local one) and the version there.
 */
export function listEnvironments(snapshot: RepositorySnapshot): Environment[] {
  const names = new Set([
    ...snapshot.localEnvironments.keys(),
    ...originEnvironmentNames(snapshot),
  ]);
  const published = publishedReleases(snapshot);
  return [...names].sort(compareEnvironments).map((name) => {
    const branch = environmentBranch(name);
    const commit =
      originObject(snapshot.origin, branchRef(branch)) ??
      snapshot.localEnvironments.get(name) ??
      null;
    const release = published.find((entry) => entry.commit === commit);
    return { name, branch, commit, version: release?.number ?? null };
  });
}

/**
 * The environments named `names`, in that order: each as the repository
 * holds its branch, or not created yet.
 */
export function environmentsNamed(
  environments: readonly Environment[],
  names: readonly string[],
): Environment[] {
  return names.map(
    (name) =>
      environments.find((environment) => environment.name === name) ?? {
        name,
        branch: environmentBranch(name),
        commit: null,
        version: null,
      },
  );
}

/**
 * The environments a publish may move when only the repository says so:
 * every environment branch but production, or Preview, not created yet, when
 * there is none.
 */
export function publishTargets(
  environments: readonly Environment[],
): Environment[] {
  const targets = environments.filter(
    ({ name }) => name !== PROMOTED_ONLY_ENVIRONMENT,
  );
  return targets.length > 0
    ? targets
    : environmentsNamed([], [FIRST_ENVIRONMENT]);
}

/** Whether an environment is production, which a project with an earlier stage only promotes to. */
export function isPromotedOnly(name: string): boolean {
  return name === PROMOTED_ONLY_ENVIRONMENT;
}

/** The number, tag and name of a version. */
export function versionRef(release: Release): VersionRef {
  return { number: release.number, tag: release.tag, name: release.name };
}

function summarize(
  release: Release,
  environments: readonly Environment[],
): VersionSummary {
  return {
    ...versionRef(release),
    commit: release.commit,
    message: release.message,
    author: release.tagger,
    publishedAt: release.taggedAt,
    environments: environments
      .filter(({ commit }) => commit === release.commit)
      .map(({ name }) => name),
  };
}

/**
 * The published versions, newest first: each local version whose tag origin
 * holds as this repository has it. Without an answer from origin, every local
 * version counts as published.
 */
export function publishedReleases(
  snapshot: RepositorySnapshot,
): readonly Release[] {
  const { origin, releases } = snapshot;
  if (origin.kind !== "reachable") return releases;
  return releases.filter(
    (release) => originObject(origin, tagRef(release.tag)) === release.object,
  );
}

/** The number of the newest published version whose tagged commit is `commit`, else `null`. */
export function publishedVersionOf(
  snapshot: RepositorySnapshot,
  commit: string,
): number | null {
  return (
    publishedReleases(snapshot).find((release) => release.commit === commit)
      ?.number ?? null
  );
}

/** Every published version of the repository, newest first. */
export function listVersions(snapshot: RepositorySnapshot): VersionSummary[] {
  const environments = listEnvironments(snapshot);
  return publishedReleases(snapshot).map((release) =>
    summarize(release, environments),
  );
}

async function commitsBetween(
  path: string,
  previous: string | null,
  commit: string,
): Promise<VersionCommit[]> {
  const range = previous === null ? [commit] : [`${previous}..${commit}`];
  const output = await git(path, [
    "log",
    "--no-show-signature",
    `--format=${COMMIT_FIELDS.join("%x00")}`,
    "-z",
    ...range,
  ]);
  const fields = output.split("\0");
  const commits: VersionCommit[] = [];
  for (
    let start = 0;
    start + COMMIT_FIELDS.length <= fields.length;
    start += COMMIT_FIELDS.length
  ) {
    const [sha = "", subject = "", author = "", date = ""] = fields.slice(
      start,
      start + COMMIT_FIELDS.length,
    );
    commits.push({ sha, subject, author, date });
  }
  return commits;
}

/** A published version found by its number, with the published version before it. */
export type VersionAt = {
  readonly release: Release;
  readonly summary: VersionSummary;
  /** The published version with the next lower number, `null` for the first one. */
  readonly previous: Release | null;
};

/** The published version with this number, or `null` when there is none. */
export function versionAt(
  snapshot: RepositorySnapshot,
  number: number,
): VersionAt | null {
  const published = publishedReleases(snapshot);
  const index = published.findIndex((release) => release.number === number);
  const release = published[index];
  if (!release) return null;
  return {
    release,
    summary: summarize(release, listEnvironments(snapshot)),
    previous: published[index + 1] ?? null,
  };
}

/**
 * A published version with its release notes, the published version before
 * it, and the files and commits since that one, or `null` when no published
 * version has its number.
 */
export async function readVersion(
  snapshot: RepositorySnapshot,
  number: number,
): Promise<VersionDetail | null> {
  const found = versionAt(snapshot, number);
  if (!found) return null;
  const { release, previous } = found;
  const [files, commits] = await Promise.all([
    filesBetween(
      snapshot.path,
      previous?.commit ?? snapshot.emptyTree,
      release.commit,
    ),
    commitsBetween(snapshot.path, previous?.commit ?? null, release.commit),
  ]);
  return {
    ...found.summary,
    releaseNotes: release.notes,
    previous: previous ? versionRef(previous) : null,
    files,
    commits,
  };
}
