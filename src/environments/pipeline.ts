import type {
  EnvironmentDeployment,
  EnvironmentDetail,
} from "@antelopejs/cloud-sdk";
import {
  type EnvironmentName,
  environmentName,
  environmentOfBranch,
} from "../git/refs";

const STAGES = ["preview", "staging", "production"] as const;

type Stage = (typeof STAGES)[number];

/** A project's durable environments, by their part in promotion. */
export interface Pipeline {
  /** The environments named after a stage, in stage order. */
  readonly stages: readonly EnvironmentDetail[];
  /**
   * The other durable environments, in the order AntelopeJS Cloud lists them.
   * None of them promotes, nor is promoted to.
   */
  readonly others: readonly EnvironmentDetail[];
}

function isStage(name: string): name is Stage {
  return STAGES.some((stage) => stage === name);
}

/** The pipeline of a project's environments. Pull-request previews take no part in it. */
export function pipelineOf(
  environments: readonly EnvironmentDetail[],
): Pipeline {
  const durable = environments.filter(({ preview }) => preview === null);
  return {
    stages: STAGES.flatMap((stage) =>
      durable.filter(({ name }) => name === stage),
    ),
    others: durable.filter(({ name }) => !isStage(name)),
  };
}

/**
 * Where a promotion of the environment `fromId` goes: the next stage the
 * project has. `undefined` for the last stage and for an environment outside
 * the pipeline.
 */
export function promotionTarget(
  environments: readonly EnvironmentDetail[],
  fromId: string,
): EnvironmentDetail | undefined {
  const { stages } = pipelineOf(environments);
  const at = stages.findIndex(({ id }) => id === fromId);
  return at === -1 ? undefined : stages[at + 1];
}

/**
 * Whether an environment serves another commit now than the one its row
 * showed, empty for none. A request that names none is never outdated.
 */
export function isOutdated(
  { serving }: EnvironmentDetail,
  shownCommit: string | undefined,
): boolean {
  return shownCommit !== undefined && shownCommit !== (serving?.commit ?? "");
}

/**
 * Why a promotion does not reach the environment it goes to: it tracks a
 * branch publishing never moves, the `env/` branch of another environment,
 * or a branch another environment tracks too, which the push would deploy.
 */
export type RouteRefusal =
  | "not_an_environment_branch"
  | "branch_of_another_environment"
  | "shared_environment_branch";

/**
 * How a promotion reaches the environment it goes to. One that alone tracks
 * its own `env/<name>` branch is reached by pushing that branch, which
 * AntelopeJS Cloud deploys (`push`). One that tracks no branch, as the CLI
 * deploys, is reached by asking AntelopeJS Cloud to deploy the commit
 * (`cloud`). Any other is not reached (`refused`).
 */
export type PromotionRoute =
  | { readonly kind: "push"; readonly environment: EnvironmentName }
  | { readonly kind: "cloud" }
  | { readonly kind: "refused"; readonly refusal: RouteRefusal };

/**
 * How a promotion reaches `target`, one of the project's `environments`,
 * from the branch it tracks.
 */
export function promotionRoute(
  target: EnvironmentDetail,
  environments: readonly EnvironmentDetail[],
): PromotionRoute {
  const { branch } = target;
  if (branch === null) return { kind: "cloud" };
  const name = environmentOfBranch(branch);
  if (name === null) {
    return { kind: "refused", refusal: "not_an_environment_branch" };
  }
  if (name !== target.name) {
    return { kind: "refused", refusal: "branch_of_another_environment" };
  }
  const shared = environments.some(
    (other) => other.id !== target.id && other.branch === branch,
  );
  return shared
    ? { kind: "refused", refusal: "shared_environment_branch" }
    : { kind: "push", environment: environmentName(name) };
}

/**
 * The latest deployment, when it failed while the environment kept serving
 * another one: `null` otherwise.
 */
export function failedTarget(
  environment: EnvironmentDetail,
): EnvironmentDeployment | null {
  const { serving, target } = environment;
  return target?.status === "failed" && target.id !== serving?.id
    ? target
    : null;
}

/** How a page names an environment: its name with a capital, as "Staging". */
export function environmentLabel(name: string): string {
  return `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
}

/** The branch AntelopeJS Cloud builds an environment named `name` from by default. */
export function defaultBranch(name: string): string {
  return `env/${name}`;
}

const SHORT_COMMIT_LENGTH = 7;

/** A commit as pages show it: its first 7 characters. */
export function shortCommit(commit: string): string {
  return commit.slice(0, SHORT_COMMIT_LENGTH);
}
