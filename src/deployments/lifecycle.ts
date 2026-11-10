const CLOUD_STATUSES = [
  "queued",
  "building",
  "checking",
  "switching",
  "succeeded",
  "failed",
  "cancelled",
] as const;

/** A deployment status as the Cloud API reports it. */
export type CloudStatus = (typeof CLOUD_STATUSES)[number];

/**
 * Where a deployment stands for this module: a Cloud status, `superseded`
 * (it went live, and its environment serves another deployment now), or
 * `unknown` (a status string this module does not know yet).
 */
export type Phase = CloudStatus | "superseded" | "unknown";

/** The route of a deployment, in order. No API reports resource provisioning. */
export const STEPS = ["queued", "build", "check", "switch", "live"] as const;

/** A step of a deployment's route. */
export type StepId = (typeof STEPS)[number];

/** The tones a status takes in the DMS blocks. */
export type Tone = "neutral" | "info" | "success" | "warning" | "error";

/** The list tab a phase falls under: In progress, Failed, or neither. */
export type Stage = "active" | "failed" | "settled";

interface PhaseRow {
  readonly label: string;
  readonly tone: Tone;
  /** No change comes after it: the follower stops, the memo may keep it. */
  readonly terminal: boolean;
  readonly stage: Stage;
  /**
   * The step the phase stands on. `reached` means the phase alone does not
   * say: the step comes from the deployment's builds ({@link reachedStep}).
   */
  readonly step: StepId | "reached";
}

/** Every phase's label, tone, end, tab and step: the one status table. */
export const LIFECYCLE = {
  queued: {
    label: "Queued",
    tone: "neutral",
    terminal: false,
    stage: "active",
    step: "queued",
  },
  building: {
    label: "Building",
    tone: "info",
    terminal: false,
    stage: "active",
    step: "build",
  },
  checking: {
    label: "Health check",
    tone: "info",
    terminal: false,
    stage: "active",
    step: "check",
  },
  switching: {
    label: "Switching traffic",
    tone: "info",
    terminal: false,
    stage: "active",
    step: "switch",
  },
  succeeded: {
    label: "Live",
    tone: "success",
    terminal: true,
    stage: "settled",
    step: "live",
  },
  superseded: {
    label: "Superseded",
    tone: "neutral",
    terminal: true,
    stage: "settled",
    step: "live",
  },
  failed: {
    label: "Failed",
    tone: "error",
    terminal: true,
    stage: "failed",
    step: "reached",
  },
  cancelled: {
    label: "Cancelled",
    tone: "warning",
    terminal: true,
    stage: "failed",
    step: "reached",
  },
  unknown: {
    label: "Unknown",
    tone: "neutral",
    terminal: false,
    stage: "active",
    step: "reached",
  },
} as const satisfies Record<Phase, PhaseRow>;

/** An active build's status, read while its deployment has no status of its own yet. */
export const BUILD_PHASES = new Map<string, CloudStatus>([
  ["queued", "queued"],
  ["starting", "building"],
  ["running", "building"],
]);

/** How one step of the route reads on the detail page. */
export type StepState = "done" | "current" | "todo" | "failed" | "skipped";

/** One step of the detail page's route. */
export interface StepView {
  readonly id: StepId;
  readonly state: StepState;
}

/** What {@link stepsOf} needs to place a deployment on its route. */
export interface Progress {
  readonly phase: Phase;
  /** The step it got to, read from its builds when the phase does not say. */
  readonly reached: StepId;
}

/** A build of a deployment, as far as {@link reachedStep} reads it. */
export interface BuildState {
  readonly status: string;
}

const KNOWN_STATUSES: ReadonlySet<string> = new Set(CLOUD_STATUSES);

function isCloudStatus(raw: string): raw is CloudStatus {
  return KNOWN_STATUSES.has(raw);
}

/** Reads a status string of the Cloud API. Unknown strings stay visible as `unknown`. */
export function parseStatus(raw: string): CloudStatus | "unknown" {
  return isCloudStatus(raw) ? raw : "unknown";
}

/** A status, made `superseded` when it went live and its environment serves another deployment. */
export function phaseOf(
  status: CloudStatus | "unknown",
  isServing: boolean,
): Phase {
  return status === "succeeded" && !isServing ? "superseded" : status;
}

/**
 * The step a deployment got to, from its builds: no build yet is `queued`, a
 * build that did not succeed is `build`, succeeded builds are `check`. A
 * failure after the build is the health check: the switch is only tried
 * after a passing one.
 */
export function reachedStep(builds: readonly BuildState[]): StepId {
  if (builds.length === 0) return "queued";
  return builds.every(({ status }) => status === "succeeded")
    ? "check"
    : "build";
}

function standingState(phase: Phase): StepState {
  if (!LIFECYCLE[phase].terminal) return "current";
  if (phase === "failed") return "failed";
  return phase === "cancelled" ? "skipped" : "done";
}

/**
 * The five steps of a deployment. Steps before the one it stands on are
 * done. The one it stands on is current while it runs, done once live,
 * failed when it failed and skipped when it was cancelled. The steps after
 * it wait while it runs and are skipped once it ended.
 */
export function stepsOf(progress: Progress): readonly StepView[] {
  const row = LIFECYCLE[progress.phase];
  const at = STEPS.indexOf(
    row.step === "reached" ? progress.reached : row.step,
  );
  const later: StepState = row.terminal ? "skipped" : "todo";
  return STEPS.map((id, index) => {
    if (index < at) return { id, state: "done" };
    if (index > at) return { id, state: later };
    return { id, state: standingState(progress.phase) };
  });
}

/** Whether nothing changes after this status: the deployment ended. */
export function isTerminal(status: CloudStatus | "unknown"): boolean {
  return LIFECYCLE[status].terminal;
}
