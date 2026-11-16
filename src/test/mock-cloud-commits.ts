import { z } from "zod";
import type { MockState } from "./mock-cloud-api";
import type { MockDeployment } from "./mock-cloud-deployments";
import { shippedServices } from "./mock-cloud-shipped";

/** A commit a publish pushed to an environment's branch, as the Cloud receives it. */
export const commitPushSchema = z.object({
  environmentId: z.string(),
  commit: z.string(),
  /** The summary its build fails with once it fails; it fails at the health check without one. */
  buildFailure: z.string().optional(),
  /** The key AntelopeJS Cloud ends it with once it fails for a reason of its own, after a build that succeeded. */
  failureKey: z.string().optional(),
});

/** What {@link deployCommit} takes. */
export type CommitPush = z.infer<typeof commitPushSchema>;

/**
 * Starts a queued deployment of a pushed commit, numbered after the
 * environment's newest, with a new revision of each of its services, and
 * answers its id. The advance control moves it on from there.
 *
 * @throws When no project of the mock has the environment.
 */
export function deployCommit(state: MockState, push: CommitPush): string {
  const environment = state.projects
    .flatMap(({ environments }) => environments)
    .find(({ id }) => id === push.environmentId);
  if (!environment)
    throw new Error(`No mock environment ${push.environmentId}`);
  const number =
    Math.max(
      0,
      ...state.deployments.deployments
        .filter(({ environmentId }) => environmentId === environment.id)
        .map((deployment) => deployment.number),
    ) + 1;
  const id = `dep-${environment.name}-${number}`;
  const deployment: MockDeployment = {
    id,
    number,
    environmentId: environment.id,
    status: "queued",
    trigger: "push",
    commit: push.commit,
    branch: `env/${environment.name}`,
    createdAt: new Date().toISOString(),
    finishedAt: null,
    revisions: shippedServices(environment).map((service) => ({
      serviceId: service.id,
      revisionId: `rev-${service.id}-${number}`,
      number,
    })),
  };
  if (push.buildFailure !== undefined) {
    deployment.buildFailure = push.buildFailure;
  }
  if (push.failureKey !== undefined) {
    deployment.failureKey = push.failureKey;
  }
  state.deployments.deployments.push(deployment);
  return id;
}
