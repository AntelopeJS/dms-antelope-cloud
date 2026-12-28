import type { CloudApi, EnvironmentDetail } from "@antelopejs/cloud-sdk";
import { environmentBranch } from "../git/refs";
import type { FollowedPublish } from "./cloud-steps";
import type { CommitDeployment } from "./deployment";
import { failureOf, readNewestDeployments } from "./ledger";
import {
  LIFECYCLE,
  type Phase,
  parseStatus,
  phaseOf,
  reachedStep,
} from "./lifecycle";

/**
 * What the Cloud runs of a publish: no environment of the project builds
 * its branch, none has a deployment of its commit yet, or that deployment.
 */
export type PublishRead =
  | { readonly kind: "untracked"; readonly branch: string }
  | { readonly kind: "waiting" }
  | { readonly kind: "found"; readonly followed: FollowedPublish };

async function deploymentOfCommit(
  api: CloudApi,
  projectId: string,
  environment: EnvironmentDetail,
  commit: string,
): Promise<{ id: string; phase: Phase } | null> {
  const found = [environment.target, environment.serving].find(
    (one) => one?.commit === commit,
  );
  if (found) {
    const isServing = environment.serving?.id === found.id;
    return {
      id: found.id,
      phase: phaseOf(parseStatus(found.status), isServing),
    };
  }
  const deployments = await readNewestDeployments(api, projectId, environment);
  const newest = deployments.find((one) => one.commit === commit);
  return newest ? { id: newest.id, phase: newest.phase } : null;
}

/**
 * The deployment of `commit` on an environment: its target or serving one,
 * else the newest of it that {@link readNewestDeployments} answers, a replaced
 * or cancelled one included. Null when it is none of those: the Cloud has not
 * picked `commit` up, or has run a full page of newer deployments since.
 */
async function readCommitDeployment(
  api: CloudApi,
  projectId: string,
  environment: EnvironmentDetail,
  commit: string,
): Promise<CommitDeployment | null> {
  const found = await deploymentOfCommit(api, projectId, environment, commit);
  if (!found) return null;
  const { id, phase } = found;
  if (LIFECYCLE[phase].step !== "reached") {
    return { id, phase, reached: "queued", failure: null };
  }
  const detail = await api.readDeployment(id);
  return {
    id,
    phase,
    reached: reachedStep(detail.builds ?? []),
    failure: failureOf(phase, detail),
  };
}

/**
 * Reads the deployment of `commit` on the Cloud environment that builds the
 * branch of the environment named `environment`, `env/<environment>`.
 */
export async function readPublish(
  api: CloudApi,
  projectId: string,
  environment: string,
  commit: string,
): Promise<PublishRead> {
  const branch = environmentBranch(environment);
  const environments = await api.environments.list(projectId);
  const tracked = environments.find((one) => one.branch === branch);
  if (!tracked) return { kind: "untracked", branch };
  const deployment = await readCommitDeployment(
    api,
    projectId,
    tracked,
    commit,
  );
  if (!deployment) return { kind: "waiting" };
  return {
    kind: "found",
    followed: { deployment, environment, serving: tracked.serving },
  };
}
