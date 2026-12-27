import type { NullPrototype } from "../null-prototype";
import {
  type GitOptions,
  type GitOutput,
  GitError,
  commandLine,
  firstErrorLine,
  git,
  redactCredentials,
  runGit,
} from "./command";
import type { OriginRef, StepId } from "./publish-job";
import type { GitIdentity } from "./publish-input";
import {
  type EnvironmentName,
  type PushTarget,
  type ReleaseTag,
  type WorkBranch,
  branchRef,
  branchTarget,
  environmentBranch,
  environmentTarget,
  pushArguments,
  shortSha,
  tagRef,
  tagTarget,
  targetRef,
} from "./refs";
import { originObject, readOrigin } from "./repository";
import type { VersionRef } from "./versions";

/**
 * What a publish writes in the repository before it pushes: a commit of the
 * working copy's changed files with its message, and its tag; a tag on HEAD
 * as it is when the working copy is clean; or nothing when HEAD is already
 * the version's tagged commit and only origin lacks it.
 */
export type LocalWrites =
  | {
      readonly kind: "commit";
      /** How many files changed, 0 for a merge that keeps every file as HEAD has it. */
      readonly files: number;
      readonly message: string;
    }
  | { readonly kind: "tag"; readonly commit: string }
  | { readonly kind: "none"; readonly commit: string };

/** Everything a publish needs, read and checked before it writes anything. */
export type PublishPlan = {
  readonly path: string;
  readonly branch: WorkBranch;
  readonly writes: LocalWrites;
  readonly version: VersionRef;
  readonly tag: ReleaseTag;
  readonly notes: string;
  readonly environment: EnvironmentName;
  /** The commit origin held for the environment branch at the check, `null` for none. */
  readonly lease: string | null;
  /** Who the commit and the tag are written as; the repository's configuration when `null`. */
  readonly identity: GitIdentity | null;
};

/** How a step ended, and what the steps after it need from it. */
export type StepOutcome<T> = {
  readonly state: "done" | "skipped";
  readonly detail: string;
  readonly value: T;
};

/** The detail of a commit step with nothing to commit. */
export const NOTHING_TO_COMMIT = "nothing to commit";

/** The detail of a tag step whose tag this repository holds already. */
export function tagAlreadyMade(tag: ReleaseTag): string {
  return `${tag} already made`;
}

/** The detail of the push step: one tag and two branches. */
export const PUSH_DETAIL = "tag + 2 branches";

/** How long a push may run: a large first push over a slow link takes minutes. */
export const PUSH_TIMEOUT_MS = 15 * 60_000;

const ATOMIC_FAILURE = "atomic push failed";
const REFUSED_MARK = "!";
const REFUSAL_REASON = /\(([^)]*)\)\s*$/u;

/** Why git refuses to push a branch whose tip origin has moved past. */
const BEHIND_ORIGIN = new Set(["fetch first", "non-fast-forward"]);

/** How a failure message names each step. */
const STEP_NAMES: NullPrototype<Readonly<Record<StepId, string>>> = {
  __proto__: null,
  commit: "The commit",
  tag: "The tag",
  move: "Moving the environment branch",
  push: "The push",
};

/** A ref origin refused: `[rejected] (fetch first)` and its reason, `fetch first`. */
type RefusedRef = {
  readonly ref: string;
  readonly summary: string;
  readonly reason: string;
};

/** The sentence a failed step reports: `The commit failed: <git's first error line>`. */
export function stepFailure(step: StepId, output: GitOutput): string {
  const line =
    firstErrorLine(output.stderr) || `git exited with code ${output.exitCode}`;
  return redactCredentials(`${STEP_NAMES[step]} failed: ${line}`);
}

function identityOptions(identity: GitIdentity | null): GitOptions {
  if (!identity) return {};
  return {
    env: {
      GIT_AUTHOR_NAME: identity.name,
      GIT_AUTHOR_EMAIL: identity.email,
      GIT_COMMITTER_NAME: identity.name,
      GIT_COMMITTER_EMAIL: identity.email,
    },
  };
}

/** The git commands a step ran and what they printed, for the publish log. */
export class StepLog {
  private readonly lines: string[] = [];

  constructor(private readonly path: string) {}

  /** Runs git, records the command and its output, and resolves whatever the exit code. */
  async run(args: readonly string[], options?: GitOptions): Promise<GitOutput> {
    const output = await runGit(this.path, args, options);
    this.lines.push(`$ ${commandLine(args)}`);
    for (const text of [output.stdout, output.stderr]) {
      if (text.trim() !== "") this.lines.push(redactCredentials(text.trim()));
    }
    return output;
  }

  /**
   * Runs git and records it, resolving with its standard output.
   *
   * @throws {GitError} When git exits with a non-zero code.
   */
  async ok(args: readonly string[], options?: GitOptions): Promise<string> {
    const output = await this.run(args, options);
    if (output.exitCode !== 0) throw new GitError(args, output);
    return output.stdout;
  }

  /** Every command and output recorded so far, one per line. */
  text(): string {
    return this.lines.join("\n");
  }
}

/** A push that failed, with what each pushed ref holds on origin afterwards: empty when origin could not be read. */
export class PushRefused extends Error {
  constructor(
    message: string,
    readonly origin: readonly OriginRef[],
  ) {
    super(message);
    this.name = "PushRefused";
  }
}

/** Commits the working copy, or reuses HEAD when there is nothing to commit. */
export async function commitChanges(
  plan: PublishPlan,
  log: StepLog,
): Promise<StepOutcome<string>> {
  if (plan.writes.kind !== "commit") {
    return {
      state: "skipped",
      detail: NOTHING_TO_COMMIT,
      value: plan.writes.commit,
    };
  }
  await log.ok(["add", "--all"]);
  await log.ok(
    ["commit", "-m", plan.writes.message],
    identityOptions(plan.identity),
  );
  const commit = (await git(plan.path, ["rev-parse", "HEAD"])).trim();
  return { state: "done", detail: `on ${plan.branch}`, value: commit };
}

/**
 * Tags the commit with the version's annotated tag, or keeps the tag a
 * refused push left when the publish pushes that version again. Never
 * replaces a tag: fails when origin holds the tag already, and git itself
 * refuses one that exists locally.
 */
export async function createTag(
  plan: PublishPlan,
  commit: string,
  log: StepLog,
): Promise<StepOutcome<undefined>> {
  if (plan.writes.kind === "none") {
    return {
      state: "skipped",
      detail: tagAlreadyMade(plan.tag),
      value: undefined,
    };
  }
  const onOrigin = await log.ok(["ls-remote", "origin", tagRef(plan.tag)]);
  if (onOrigin.trim() !== "") {
    throw new Error(
      `${plan.tag} already exists on origin and is left as it is. Publish again to make the next version.`,
    );
  }
  const message = plan.notes
    ? `${plan.version.name}\n\n${plan.notes}`
    : plan.version.name;
  await log.ok(
    ["tag", "-a", "--cleanup=whitespace", "-m", message, plan.tag, commit],
    identityOptions(plan.identity),
  );
  return {
    state: "done",
    detail: `annotated · ${plan.version.name}`,
    value: undefined,
  };
}

/** Points the local environment branch at the commit. */
export async function moveEnvironment(
  plan: PublishPlan,
  commit: string,
  log: StepLog,
): Promise<StepOutcome<undefined>> {
  await log.ok(["branch", "-f", environmentBranch(plan.environment), commit]);
  return { state: "done", detail: `to ${shortSha(commit)}`, value: undefined };
}

function refusedRefs(stdout: string): RefusedRef[] {
  return stdout
    .split("\n")
    .filter((line) => line.startsWith(REFUSED_MARK))
    .map((line) => {
      const [, refspec = "", summary = ""] = line.split("\t");
      return {
        ref: refspec.split(":").pop() ?? refspec,
        summary,
        reason: REFUSAL_REASON.exec(summary)?.[1] ?? summary,
      };
    });
}

/**
 * Says why origin refused the push. Origin's work branch ahead of this copy
 * gets a sentence of its own, since pulling is the way out; any other
 * refusal names the first ref origin refused for a reason of its own.
 */
function pushFailureMessage(plan: PublishPlan, output: GitOutput): string {
  const causes = refusedRefs(output.stdout).filter(
    ({ reason }) => reason !== ATOMIC_FAILURE,
  );
  const branch = branchRef(plan.branch);
  if (
    causes.some(
      ({ ref, reason }) => ref === branch && BEHIND_ORIGIN.has(reason),
    )
  ) {
    return `origin has commits on ${plan.branch} that this copy does not have. Pull them, then publish again.`;
  }
  const [cause] = causes;
  if (!cause) return stepFailure("push", output);
  return redactCredentials(
    `${STEP_NAMES.push} failed: ${cause.ref} ${cause.summary}`,
  );
}

async function originReached(
  plan: PublishPlan,
  targets: readonly PushTarget[],
  commit: string,
): Promise<OriginRef[]> {
  const [origin, tagObject] = await Promise.all([
    readOrigin(plan.path, targets.map(targetRef)),
    git(plan.path, ["rev-parse", tagRef(plan.tag)]),
  ]);
  if (origin.kind !== "reachable") return [];
  return targets.map((target) => {
    const ref = targetRef(target);
    const pushed = target.kind === "tag" ? tagObject.trim() : commit;
    return { ref, reached: originObject(origin, ref) === pushed };
  });
}

/**
 * Pushes the branch, the tag and the environment branch to origin in one
 * atomic push. After a refusal, reads origin again to say which refs hold
 * what the publish pushed.
 *
 * @throws {PushRefused} When origin refuses the push.
 */
export async function pushVersion(
  plan: PublishPlan,
  commit: string,
  log: StepLog,
): Promise<StepOutcome<undefined>> {
  const targets = [
    branchTarget(plan.branch),
    tagTarget(plan.tag),
    environmentTarget(plan.environment, plan.lease),
  ];
  const output = await log.run(pushArguments(targets), {
    timeoutMs: PUSH_TIMEOUT_MS,
  });
  if (output.exitCode !== 0) {
    throw new PushRefused(
      pushFailureMessage(plan, output),
      await originReached(plan, targets, commit),
    );
  }
  return { state: "done", detail: PUSH_DETAIL, value: undefined };
}
