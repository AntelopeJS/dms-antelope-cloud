const ENVIRONMENT_PREFIX = "env/";
const RELEASE_PREFIX = "release/v";
const RELEASE_TAG = /^release\/v([1-9]\d{0,8})$/u;
const ENVIRONMENT_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/u;
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const BRANCH_REFS = "refs/heads/";
const SHORT_SHA = 7;
const TAG_REFS = "refs/tags/";

declare const workBranchBrand: unique symbol;
declare const releaseTagBrand: unique symbol;
declare const environmentNameBrand: unique symbol;
declare const commitIdBrand: unique symbol;

/** A branch the publish commits on: any branch but an `env/*` one. */
export type WorkBranch = string & { readonly [workBranchBrand]: true };

/** A version tag, `release/v<N>` with N a whole number from 1. */
export type ReleaseTag = string & { readonly [releaseTagBrand]: true };

/** The name of an environment, `preview` for the branch `env/preview`. */
export type EnvironmentName = string & {
  readonly [environmentNameBrand]: true;
};

/** A full commit id, as {@link commitId} reads it. */
export type CommitId = string & { readonly [commitIdBrand]: true };

/**
 * A ref the publish pushes to origin. A branch or a tag is pushed only as a
 * fast-forward or a creation. An environment branch alone may move to an
 * unrelated commit, and only while origin still holds `lease`, the commit
 * read before the publish started (`null`: origin had no such branch). It
 * gets `commit`, a full commit id, or the local branch of the same name when
 * `commit` is `null`.
 */
export type PushTarget =
  | { readonly kind: "branch"; readonly branch: WorkBranch }
  | { readonly kind: "tag"; readonly tag: ReleaseTag }
  | {
      readonly kind: "environment";
      readonly environment: EnvironmentName;
      readonly lease: string | null;
      readonly commit: string | null;
    };

function isWorkBranch(name: string): name is WorkBranch {
  return (
    name !== "" && !name.startsWith("-") && !name.startsWith(ENVIRONMENT_PREFIX)
  );
}

function isReleaseTag(name: string): name is ReleaseTag {
  return RELEASE_TAG.test(name);
}

function isEnvironmentName(name: string): name is EnvironmentName {
  return ENVIRONMENT_NAME.test(name);
}

function isCommitId(raw: string): raw is CommitId {
  return OBJECT_ID.test(raw);
}

/**
 * Checks a branch name the publish may commit on.
 *
 * @throws When the name is empty or an `env/*` branch.
 */
export function workBranch(name: string): WorkBranch {
  if (!isWorkBranch(name)) {
    throw new Error(`"${name}" is not a branch the publish may commit on`);
  }
  return name;
}

/**
 * Checks a version tag name.
 *
 * @throws When the name is not `release/v<N>`.
 */
function releaseTag(name: string): ReleaseTag {
  if (!isReleaseTag(name)) {
    throw new Error(`"${name}" is not a release/v<N> tag`);
  }
  return name;
}

/** The tag of version `number`, `release/v16` for 16. */
export function releaseTagOf(number: number): ReleaseTag {
  return releaseTag(`${RELEASE_PREFIX}${number}`);
}

/** The version number a tag name carries, or `null` for any other name. */
export function releaseNumber(name: string): number | null {
  const match = RELEASE_TAG.exec(name);
  return match?.[1] === undefined ? null : Number(match[1]);
}

/** Whether a name is a valid environment name, `preview` but not `Preview`. */
export function isValidEnvironmentName(name: string): boolean {
  return isEnvironmentName(name);
}

/**
 * Checks an environment name.
 *
 * @throws When the name is not lowercase letters, digits and dashes.
 */
export function environmentName(name: string): EnvironmentName {
  if (!isEnvironmentName(name)) {
    throw new Error(`"${name}" is not an environment name`);
  }
  return name;
}

/** The branch of an environment, `env/preview` for `preview`. */
export function environmentBranch(name: string): string {
  return `${ENVIRONMENT_PREFIX}${name}`;
}

/** The environment a branch serves, `preview` for `env/preview`, else `null`. */
export function environmentOfBranch(branch: string): string | null {
  if (!branch.startsWith(ENVIRONMENT_PREFIX)) return null;
  const name = branch.slice(ENVIRONMENT_PREFIX.length);
  return isEnvironmentName(name) ? name : null;
}

/** Whether HEAD on this branch would let the publish move it as an environment. */
export function isEnvironmentBranch(branch: string): boolean {
  return branch.startsWith(ENVIRONMENT_PREFIX);
}

/**
 * Reads a full commit id, 40 or 64 lowercase hexadecimal digits.
 *
 * @returns The id, or `undefined` for anything else, such as a short id or a
 * ref name.
 */
export function commitId(raw: string | null | undefined): CommitId | undefined {
  return raw && isCommitId(raw) ? raw : undefined;
}

/** The first characters of a commit id, as git shows it: `4be81a2`. */
export function shortSha(commit: string): string {
  return commit.slice(0, SHORT_SHA);
}

/** The full ref of a branch, `refs/heads/develop`. */
export function branchRef(branch: string): string {
  return `${BRANCH_REFS}${branch}`;
}

/** The branch a full ref names, `develop` for `refs/heads/develop`, else `null`. */
export function branchOfRef(ref: string): string | null {
  return ref.startsWith(BRANCH_REFS) ? ref.slice(BRANCH_REFS.length) : null;
}

/** The full ref of a tag, `refs/tags/release/v16`. */
export function tagRef(tag: string): string {
  return `${TAG_REFS}${tag}`;
}

/** A branch pushed to origin as a fast-forward. */
export function branchTarget(name: string): PushTarget {
  return { kind: "branch", branch: workBranch(name) };
}

/** A version tag pushed to origin as a new tag. */
export function tagTarget(name: string): PushTarget {
  return { kind: "tag", tag: releaseTag(name) };
}

/**
 * An environment branch pushed to origin while origin still holds `lease`:
 * to `commit`, or to the local branch of the same name.
 *
 * @throws When `commit` is not a full commit id.
 */
export function environmentTarget(
  name: string,
  lease: string | null,
  commit: string | null = null,
): PushTarget {
  if (commit !== null && !isCommitId(commit)) {
    throw new Error(`"${commit}" is not a full commit id`);
  }
  return {
    kind: "environment",
    environment: environmentName(name),
    lease,
    commit,
  };
}

/** The full ref a target writes on origin, `refs/heads/env/preview`. */
export function targetRef(target: PushTarget): string {
  if (target.kind === "tag") return tagRef(target.tag);
  if (target.kind === "branch") return branchRef(target.branch);
  return branchRef(environmentBranch(target.environment));
}

/**
 * The arguments of one atomic push of the targets to origin, and of no other
 * tag, whatever `push.followTags` says. No refspec
 * carries `+`: an environment branch moves past a non-fast-forward through
 * its `--force-with-lease`, which git honours only without `+`.
 */
export function pushArguments(targets: readonly PushTarget[]): string[] {
  const leases = targets.flatMap((target) =>
    target.kind === "environment"
      ? [`--force-with-lease=${targetRef(target)}:${target.lease ?? ""}`]
      : [],
  );
  const refspecs = targets.map((target) => {
    const ref = targetRef(target);
    const source =
      target.kind === "environment" && target.commit !== null
        ? target.commit
        : ref;
    return `${source}:${ref}`;
  });
  return [
    "push",
    "--atomic",
    "--porcelain",
    "--no-follow-tags",
    ...leases,
    "origin",
    ...refspecs,
  ];
}
