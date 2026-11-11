import type { CloudApi } from "@antelopejs/cloud-sdk";
import { environmentBranch } from "../git/refs";
import type { FollowedPublish } from "./cloud-steps";
import { readCommitDeployment } from "./ledger";

/**
 * What the Cloud runs of a publish: no environment of the project builds
 * its branch, none has a deployment of its commit yet, or that deployment.
 */
export type PublishRead =
  | { readonly kind: "untracked"; readonly branch: string }
  | { readonly kind: "waiting" }
  | { readonly kind: "found"; readonly followed: FollowedPublish };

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
