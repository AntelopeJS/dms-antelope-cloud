import { randomUUID } from "node:crypto";
import {
  checkRepository,
  isPublished,
  readNextVersion,
  readUncommitted,
  readUnpublished,
  type Unpublished,
} from "./changes";
import { GitError, redactCredentials } from "./command";
import {
  type JobEvent,
  type PublishJob,
  type StepId,
  type StepLabels,
  reduceJob,
  startJob,
} from "./publish-job";
import {
  type GitIdentity,
  missingMessage,
  type PublishInput,
} from "./publish-input";
import {
  type LocalWrites,
  NOTHING_TO_COMMIT,
  PUSH_DETAIL,
  type PublishPlan,
  PushRefused,
  StepLog,
  type StepOutcome,
  commitChanges,
  createTag,
  moveEnvironment,
  pushVersion,
  stepFailure,
  tagAlreadyMade,
} from "./publish-steps";
import {
  branchRef,
  environmentBranch,
  environmentName,
  type ReleaseTag,
  releaseTagOf,
  shortSha,
} from "./refs";
import {
  nothingToPublish,
  promotionRunning,
  publishRunning,
  type Refusal,
} from "./refusal";
import {
  forgetOrigin,
  originObject,
  type RepositorySnapshot,
  readRepository,
} from "./repository";
import { type VersionRef, versionRef } from "./versions";
import { beginPublish, endPublish } from "./write-lock";

/**
 * How the publish route answers: the started publish, or why none started,
 * 400 for a request that lacks what the publish needs and 409 otherwise.
 */
export type PublishAnswer =
  | { readonly status: 202; readonly job: PublishJob }
  | { readonly status: 400 | 409; readonly refusal: Refusal };

type Preflight =
  | { readonly kind: "refused"; readonly refusal: Refusal }
  | { readonly kind: "ready"; readonly plan: PublishPlan };

let latestJob: PublishJob | null = null;

/** The latest publish of this process, running or ended. */
export function currentJob(): PublishJob | null {
  return latestJob;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** What the publish writes locally, and the version it pushes. */
type ReleasePlan = {
  readonly writes: LocalWrites;
  readonly version: VersionRef;
  readonly tag: ReleaseTag;
};

type ReleaseDecision =
  | { readonly kind: "refused"; readonly refusal: Refusal }
  | { readonly kind: "planned"; readonly plan: ReleasePlan };

/**
 * Plans the version the publish pushes: the pending one again, which needs
 * nothing of the request but its environment, or a new one, which needs a
 * commit message.
 */
async function planRelease(
  snapshot: RepositorySnapshot,
  unpublished: Unpublished,
  input: PublishInput,
): Promise<ReleaseDecision> {
  const next = await readNextVersion(snapshot, unpublished);
  if (next.kind === "retry") {
    const { release } = next;
    return {
      kind: "planned",
      plan: {
        writes: { kind: "none", commit: release.commit },
        version: versionRef(release),
        tag: releaseTagOf(release.number),
      },
    };
  }
  const { message } = input;
  if (!message) return { kind: "refused", refusal: missingMessage() };
  const { number } = next;
  const { head } = snapshot;
  const tag = releaseTagOf(number);
  const uncommitted = await readUncommitted(snapshot, unpublished);
  return {
    kind: "planned",
    plan: {
      writes:
        uncommitted.length === 0 && head !== null && !snapshot.isMerging
          ? { kind: "tag", commit: head }
          : { kind: "commit", files: uncommitted.length, message },
      version: { number, tag, name: input.versionName || `Version ${number}` },
      tag,
    },
  };
}

async function preflight(
  path: string,
  input: PublishInput,
  identity: GitIdentity | null,
): Promise<Preflight> {
  const read = await readRepository(path, "fresh");
  if (read.kind === "refused") return read;
  const { snapshot } = read;
  const check = checkRepository(snapshot);
  if (check.kind === "refused") return check;
  const unpublished = await readUnpublished(snapshot);
  if (unpublished.refusal !== null) {
    return { kind: "refused", refusal: unpublished.refusal };
  }
  if (isPublished(snapshot, unpublished)) {
    return { kind: "refused", refusal: nothingToPublish() };
  }
  const release = await planRelease(snapshot, unpublished, input);
  if (release.kind === "refused") return release;
  const environment = environmentName(input.environment);
  const lease = originObject(
    snapshot.origin,
    branchRef(environmentBranch(environment)),
  );
  return {
    kind: "ready",
    plan: {
      path,
      branch: check.branch,
      ...release.plan,
      notes: input.releaseNotes ?? "",
      environment,
      lease: lease ?? null,
      identity,
    },
  };
}

function stepLabels(plan: PublishPlan): StepLabels {
  const { writes } = plan;
  return {
    commit:
      writes.kind === "commit"
        ? {
            title: `Commit ${writes.files === 0 ? "the merge" : plural(writes.files, "file")}`,
            detail: `on ${plan.branch}`,
          }
        : { title: "Commit", detail: NOTHING_TO_COMMIT },
    tag: {
      title: `Tag ${plan.tag}`,
      detail:
        writes.kind === "none"
          ? tagAlreadyMade(plan.tag)
          : `annotated · ${plan.version.name}`,
    },
    move: {
      title: `Move ${environmentBranch(plan.environment)}`,
      detail:
        writes.kind === "commit"
          ? "to the new commit"
          : `to ${shortSha(writes.commit)}`,
    },
    push: { title: "Push to origin", detail: PUSH_DETAIL },
  };
}

/** Stops a publish after a step failed and its failure was recorded. */
class PublishHalted extends Error {}

async function runPublish(
  plan: PublishPlan,
  update: (event: JobEvent) => void,
): Promise<void> {
  const step = async <T>(
    id: StepId,
    body: (log: StepLog) => Promise<StepOutcome<T>>,
  ): Promise<T> => {
    update({ type: "started", step: id });
    const log = new StepLog(plan.path);
    try {
      const outcome = await body(log);
      update({
        type: "finished",
        step: id,
        state: outcome.state,
        detail: outcome.detail,
        log: log.text(),
        at: new Date().toISOString(),
      });
      return outcome.value;
    } catch (error) {
      update({
        type: "failed",
        step: id,
        message:
          error instanceof GitError
            ? stepFailure(id, error.output)
            : redactCredentials(
                error instanceof Error ? error.message : String(error),
              ),
        log: log.text(),
        origin: error instanceof PushRefused ? error.origin : [],
        at: new Date().toISOString(),
      });
      throw new PublishHalted();
    }
  };
  try {
    const commit = await step("commit", (log) => commitChanges(plan, log));
    update({ type: "committed", commit });
    await step("tag", (log) => createTag(plan, commit, log));
    await step("move", (log) => moveEnvironment(plan, commit, log));
    await step("push", (log) => pushVersion(plan, commit, log));
  } catch (error) {
    if (!(error instanceof PublishHalted)) throw error;
  }
}

/** Runs a checked publish in the background and answers its job as it starts. */
function launch(plan: PublishPlan): PublishJob {
  const started = startJob(
    randomUUID(),
    plan.version,
    plan.environment,
    stepLabels(plan),
    new Date().toISOString(),
  );
  latestJob = started;
  let job = started;
  void runPublish(plan, (event) => {
    job = reduceJob(job, event);
    latestJob = job;
  }).finally(() => {
    forgetOrigin(plan.path);
    endPublish();
  });
  return started;
}

/**
 * Starts publishing the working copy at `path` as the next version: checks
 * the repository, then runs the four steps in the background. One publish
 * runs at a time in the process, and none while a promotion moves an
 * environment branch.
 */
export async function startPublish(
  path: string,
  input: PublishInput,
  identity: GitIdentity | null,
): Promise<PublishAnswer> {
  const holder = beginPublish();
  if (holder !== null) {
    return {
      status: 409,
      refusal: holder === "publish" ? publishRunning() : promotionRunning(),
    };
  }
  let launched = false;
  try {
    const checked = await preflight(path, input, identity);
    if (checked.kind === "refused") {
      const { refusal } = checked;
      return {
        status: refusal.code === "invalid_input" ? 400 : 409,
        refusal,
      };
    }
    const job = launch(checked.plan);
    launched = true;
    return { status: 202, job };
  } finally {
    if (!launched) endPublish();
  }
}
