import type { VersionRef } from "./versions";

/** The four steps of a publish, in the order they run. */
export const STEP_ORDER = ["commit", "tag", "move", "push"] as const;

/** One step of a publish. */
export type StepId = (typeof STEP_ORDER)[number];

/** Where a step stands. */
type StepState = "todo" | "running" | "done" | "skipped" | "failed";

/** A step of a publish as the publish dialog shows it. */
type PublishStep = {
  readonly id: StepId;
  readonly state: StepState;
  /** "Commit 7 files", "Tag release/v16", "Move env/preview", "Push to origin". */
  readonly title: string;
  /** "on develop", "annotated · v2.16", "to 4be81a2", "tag + 2 branches". */
  readonly detail: string;
  /** Each git command the step ran (`$ git …`) and what it printed, credentials hidden. */
  readonly log: string;
};

/** Whether origin holds, after a failed push, the object the publish pushed to a ref. */
export type OriginRef = { readonly ref: string; readonly reached: boolean };

/** Where a publish stopped and what it left on origin. */
type PublishFailure = {
  readonly step: StepId;
  readonly message: string;
  /** Each ref the push step sent; empty when the publish stopped before it, or when origin could not be read after it. */
  readonly origin: readonly OriginRef[];
};

/** A publish of this process: the version it makes and its four steps. */
export type PublishJob = {
  readonly id: string;
  readonly status: "running" | "succeeded" | "failed";
  readonly version: VersionRef;
  readonly environment: string;
  readonly steps: readonly PublishStep[];
  readonly failure: PublishFailure | null;
  /** The commit the publish pushes, known once the commit step ended; `null` before. */
  readonly commit: string | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
};

/** What happened to a running publish. */
export type JobEvent =
  | { readonly type: "started"; readonly step: StepId }
  | {
      readonly type: "finished";
      readonly step: StepId;
      readonly state: "done" | "skipped";
      readonly detail: string;
      readonly log: string;
      readonly at: string;
    }
  | { readonly type: "committed"; readonly commit: string }
  | {
      readonly type: "failed";
      readonly step: StepId;
      readonly message: string;
      readonly log: string;
      readonly origin: readonly OriginRef[];
      readonly at: string;
    };

/** The title and detail of each step before it runs. */
export type StepLabels = Readonly<
  Record<StepId, { readonly title: string; readonly detail: string }>
>;

/** A new running publish whose steps are all still to do. */
export function startJob(
  id: string,
  version: VersionRef,
  environment: string,
  labels: StepLabels,
  startedAt: string,
): PublishJob {
  return {
    id,
    status: "running",
    version,
    environment,
    steps: STEP_ORDER.map((step) => ({
      id: step,
      state: "todo",
      ...labels[step],
      log: "",
    })),
    failure: null,
    commit: null,
    startedAt,
    finishedAt: null,
  };
}

function expectState(
  job: PublishJob,
  step: StepId,
  state: StepState,
): PublishStep {
  const current = job.steps.find(({ id }) => id === step);
  if (job.status !== "running" || current?.state !== state) {
    throw new Error(
      `The ${step} step of publish ${job.id} is not ${state}: ${current?.state ?? "missing"}`,
    );
  }
  return current;
}

function replaceStep(job: PublishJob, step: PublishStep): PublishStep[] {
  return job.steps.map((current) => (current.id === step.id ? step : current));
}

function start(job: PublishJob, step: StepId): PublishJob {
  const next = job.steps.find(({ state }) => state === "todo");
  if (next?.id !== step) {
    throw new Error(`Publish ${job.id} cannot start ${step} now`);
  }
  return {
    ...job,
    steps: replaceStep(job, {
      ...expectState(job, step, "todo"),
      state: "running",
    }),
  };
}

function committed(job: PublishJob, commit: string): PublishJob {
  const step = job.steps.find(({ id }) => id === "commit");
  const ended = step?.state === "done" || step?.state === "skipped";
  if (job.status !== "running" || !ended || job.commit !== null) {
    throw new Error(`Publish ${job.id} cannot name its commit now`);
  }
  return { ...job, commit };
}

/**
 * Applies an event to a publish. A step starts only after the ones before it
 * ended; the publish names its commit once the commit step ended; it succeeds
 * when its last step ends, and fails, leaving the steps after it to do, when
 * one step fails.
 *
 * @throws When the event does not follow from the publish's state.
 */
export function reduceJob(job: PublishJob, event: JobEvent): PublishJob {
  if (event.type === "started") return start(job, event.step);
  if (event.type === "committed") return committed(job, event.commit);
  const running = expectState(job, event.step, "running");
  if (event.type === "failed") {
    return {
      ...job,
      status: "failed",
      steps: replaceStep(job, { ...running, state: "failed", log: event.log }),
      failure: {
        step: event.step,
        message: event.message,
        origin: event.origin,
      },
      finishedAt: event.at,
    };
  }
  const steps = replaceStep(job, {
    ...running,
    state: event.state,
    detail: event.detail,
    log: event.log,
  });
  const last = event.step === STEP_ORDER[STEP_ORDER.length - 1];
  return {
    ...job,
    status: last ? "succeeded" : "running",
    steps,
    finishedAt: last ? event.at : null,
  };
}
