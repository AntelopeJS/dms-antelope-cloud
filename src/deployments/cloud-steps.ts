import { missingProjectText } from "../connection/missing";
import { BUILD_LOG_QUERY, CANCELLED_TITLE, failedAt } from "./content";
import type { CommitDeployment } from "./deployment";
import { type Phase, type StepId, type StepState, stepsOf } from "./lifecycle";

/** A Cloud step of a publish, after the four git steps. */
type CloudStepId = "provision" | "build" | "health" | "switch";

/** How a Cloud step of a publish stands. */
type CloudStepStatus = "todo" | "running" | "done" | "skipped" | "failed";

/** One Cloud step of a publish. */
interface CloudStep {
  readonly id: CloudStepId;
  readonly status: CloudStepStatus;
}

/** Where the deployment of a publish ended up, or that it still runs. */
type PublishOutcome = "running" | "live" | "failed";

/**
 * Why the Cloud has nothing to show for the project this DMS publishes: the
 * DMS is not connected or its sign-in was revoked, the project no longer
 * exists on the Cloud, its token is not allowed to read it, or the Cloud did
 * not answer.
 */
export type CloudGap =
  | "not_connected"
  | "no_project"
  | "forbidden"
  | "unreachable";

/** Why the Cloud steps of a publish cannot be followed. */
type UnavailableReason = CloudGap | "untracked";

/**
 * The Cloud steps of one publish: why they cannot be followed, `waiting`
 * until the Cloud runs a deployment of its commit, then that deployment's
 * steps and, once it failed, the step it stopped at and what visitors see.
 */
export type PublishSteps =
  | {
      readonly state: "unavailable";
      readonly reason: UnavailableReason;
      readonly message: string;
    }
  | { readonly state: "waiting"; readonly steps: readonly CloudStep[] }
  | {
      readonly state: "following";
      readonly deploymentId: string;
      readonly deploymentUrl: string;
      readonly steps: readonly CloudStep[];
      readonly outcome: PublishOutcome;
      readonly failure: {
        readonly title: string;
        readonly visitors: string;
        /** Opens the failed build's log on the deployment's page; null when no build failed. */
        readonly buildLogUrl: string | null;
      } | null;
    };

/** The number of the published version whose tagged commit is the one given, else null. */
export type ReleaseLookup = (commit: string) => number | null;

/** A deployment an environment serves, as far as naming it goes. */
export interface Served {
  readonly number: number;
  readonly commit: string | null;
}

/** The deployment of a publish's commit, and what its environment serves. */
export interface FollowedPublish {
  readonly deployment: CommitDeployment;
  readonly environment: string;
  readonly serving: Served | null;
}

const CLOUD_STEPS: Readonly<Record<Exclude<CloudStepId, "provision">, StepId>> =
  {
    build: "build",
    health: "check",
    switch: "switch",
  };

const CLOUD_STATUSES: Readonly<Record<StepState, CloudStepStatus>> = {
  done: "done",
  current: "running",
  todo: "todo",
  failed: "failed",
  skipped: "skipped",
};

const OUTCOMES: Readonly<Record<Phase, PublishOutcome>> = {
  queued: "running",
  building: "running",
  checking: "running",
  switching: "running",
  unknown: "running",
  succeeded: "live",
  superseded: "live",
  failed: "failed",
  cancelled: "failed",
};

const WAITING: PublishSteps = {
  state: "waiting",
  steps: [
    { id: "provision", status: "todo" },
    { id: "build", status: "todo" },
    { id: "health", status: "todo" },
    { id: "switch", status: "todo" },
  ],
};

const UNAVAILABLE_MESSAGES: Readonly<Record<CloudGap, string>> = {
  not_connected:
    "Connect this DMS to an AntelopeJS Cloud project to follow its deployment.",
  get no_project() {
    return missingProjectText(
      "The AntelopeJS Cloud project this DMS publishes no longer exists, so nothing deploys this version. Choose another project on the Connection page.",
    );
  },
  forbidden:
    "AntelopeJS Cloud does not allow this token to follow the deployment of this project, so it cannot be followed here.",
  unreachable:
    "AntelopeJS Cloud did not answer, so its deployment cannot be followed here. Open Deployments to see it.",
};

/** `preview` → `Preview`. */
export function environmentLabel(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** What a served deployment is called: `v15`, its git version, else `#4`. */
export function servedName(served: Served, releaseOf: ReleaseLookup): string {
  const release = served.commit === null ? null : releaseOf(served.commit);
  return release === null ? `#${served.number}` : `v${release}`;
}

/** Why a publish's Cloud steps cannot be followed, said in words. */
export function unavailableSteps(reason: CloudGap): PublishSteps {
  return {
    state: "unavailable",
    reason,
    message: UNAVAILABLE_MESSAGES[reason],
  };
}

/** No Cloud environment builds the branch a publish moved. */
export function untrackedSteps(branch: string): PublishSteps {
  return {
    state: "unavailable",
    reason: "untracked",
    message: `No AntelopeJS Cloud environment builds ${branch}, so nothing deploys this version.`,
  };
}

/** The Cloud steps before the Cloud runs a deployment of the commit. */
export function waitingSteps(): PublishSteps {
  return WAITING;
}

function cloudSteps(deployment: CommitDeployment): CloudStep[] {
  const states = new Map(
    stepsOf(deployment).map(({ id, state }) => [id, state]),
  );
  const status = (id: StepId) => CLOUD_STATUSES[states.get(id) ?? "todo"];
  return [
    {
      id: "provision",
      status: status("queued") === "running" ? "todo" : "skipped",
    },
    { id: "build", status: status(CLOUD_STEPS.build) },
    { id: "health", status: status(CLOUD_STEPS.health) },
    { id: "switch", status: status(CLOUD_STEPS.switch) },
  ];
}

function failureTitle(deployment: CommitDeployment): string {
  if (deployment.phase === "cancelled") return CANCELLED_TITLE;
  const step = deployment.failure?.step ?? deployment.reached;
  const summary = deployment.failure?.summary ?? null;
  return summary === null ? failedAt(step) : `${failedAt(step)}: ${summary}`;
}

/** What visitors of the environment see after a deployment failed there. */
function visitors(followed: FollowedPublish, releaseOf: ReleaseLookup): string {
  const label = environmentLabel(followed.environment);
  if (followed.serving === null) return `Visitors get no site on ${label} yet.`;
  const name = servedName(followed.serving, releaseOf);
  return `Visitors still see ${name} on ${label}: AntelopeJS Cloud kept it serving.`;
}

/**
 * The four Cloud steps of a publish, read from the deployment of its commit.
 * No Cloud signal reports provisioning: it is skipped once the deployment
 * left the queue, and waits before. `releaseOf` names what visitors still
 * see once it failed, and is read only then.
 */
export async function followingSteps(
  followed: FollowedPublish,
  deploymentUrl: string,
  releaseOf: () => Promise<ReleaseLookup>,
): Promise<PublishSteps> {
  const { deployment } = followed;
  const outcome = OUTCOMES[deployment.phase];
  return {
    state: "following",
    deploymentId: deployment.id,
    deploymentUrl,
    steps: cloudSteps(deployment),
    outcome,
    failure:
      outcome === "failed"
        ? {
            title: failureTitle(deployment),
            visitors: visitors(followed, await releaseOf()),
            buildLogUrl:
              (deployment.failure?.buildId ?? null) === null
                ? null
                : `${deploymentUrl}?${BUILD_LOG_QUERY}`,
          }
        : null,
  };
}
