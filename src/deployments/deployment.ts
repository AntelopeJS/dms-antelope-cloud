import type { Phase, StepId } from "./lifecycle";

/** What started a deployment, when the Cloud API says. */
export type Trigger = "push" | "promotion" | "rollback" | "upload" | "restart";

/**
 * One deployment AntelopeJS Cloud ran on an environment of the project.
 * `number`, `commit`, `branch`, `trigger` and the times are null when the
 * Cloud API does not say.
 */
export interface Deployment {
  readonly id: string;
  readonly environment: { readonly id: string; readonly name: string };
  readonly phase: Phase;
  /** Counts up within its environment. */
  readonly number: number | null;
  readonly commit: string | null;
  readonly branch: string | null;
  readonly trigger: Trigger | null;
  readonly startedAt: Date | null;
  readonly finishedAt: Date | null;
}

/** The revision of one service that a deployment rolled out. */
export interface ShippedRevision {
  readonly serviceId: string;
  readonly serviceName: string;
  readonly revisionNumber: number;
}

/** Why a deployment failed, as its detail page tells it. */
export interface DeploymentFailure {
  readonly step: StepId;
  /** The build log's summary; null when the Cloud API gives none. */
  readonly summary: string | null;
  /** The platform failed, not the source: deploying the same commit again is the way out. */
  readonly platform: boolean;
  /** The build that failed, whose log says the rest; null when no build did. */
  readonly buildId: string | null;
}

/** Why an environment cannot go back to a deployment: a `$dms_antelope_cloud.errors.*` key. */
type RollbackRefusal =
  | "rollback_not_found"
  | "rollback_serving"
  | "rollback_in_progress"
  | "rollback_missing_revision";

/** One service to move, and the revision it goes back to. */
export interface RollbackMove {
  readonly serviceId: string;
  readonly serviceName: string;
  readonly revisionId: string;
}

/**
 * What rolling an environment back to a deployment does. Services already
 * on their revision of it are left out of `moves`, so a plan made after a
 * half-done rollback moves only what is left.
 */
export type RollbackPlan =
  | {
      readonly kind: "ready";
      readonly environmentName: string;
      readonly moves: readonly RollbackMove[];
    }
  | { readonly kind: "refused"; readonly reason: RollbackRefusal };

/** A deployment with what its detail page shows beyond the list row. */
export interface DeploymentDetail extends Deployment {
  readonly revisions: readonly ShippedRevision[];
  readonly reached: StepId;
  readonly queuePosition: number | null;
  readonly failure: DeploymentFailure | null;
  /** What the environment serves now; after a failed deployment, the one before. */
  readonly serving: { readonly id: string; readonly number: number } | null;
  /** What rolling its environment back to it would do, planned from the same read. */
  readonly rollback: RollbackPlan;
}

/** What {@link rollBack} did. */
export type RollbackOutcome =
  | { readonly kind: "done"; readonly environmentName: string }
  | { readonly kind: "refused"; readonly reason: RollbackRefusal }
  | {
      readonly kind: "partial";
      readonly moved: readonly string[];
      readonly left: readonly string[];
    };

/** Where the deployment of a commit stands on its route. */
export interface CommitDeployment {
  readonly id: string;
  readonly phase: Phase;
  /** The step it got to, read from its builds when the phase does not say. */
  readonly reached: StepId;
  /** Null unless it failed or was cancelled. */
  readonly failure: DeploymentFailure | null;
}
