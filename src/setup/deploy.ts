import type { CloudApi } from "@antelopejs/cloud-sdk";
import { cloudSettings } from "../config";
import { branchRef } from "../git/refs";
import {
  type OriginRead,
  originObject,
  readRepository,
} from "../git/repository";
import {
  blocking,
  type EnvironmentReading,
  type Expected,
  readEnvironment,
  readProjectNow,
} from "./lacks";

/**
 * The code AntelopeJS Cloud refuses a deployment with while a database its
 * app links to is not delivered yet: for a minute or two after the database
 * is created. Deploying again once it is succeeds.
 */
export const LINKED_SERVICES_NOT_DEPLOYED =
  "cloud.errors.deploy.linked_services_not_deployed";

/** The code a first build is recorded as failed with when origin does not answer. */
export const ORIGIN_UNREACHABLE = "origin_unreachable";

/**
 * What the apply asks AntelopeJS Cloud to build for an environment whose
 * services it never deployed: the commit that `branch` holds on origin, and
 * the version tagged there, `null` for none.
 */
export interface PlannedDeploy {
  readonly branch: string;
  readonly commit: string;
  readonly version: string | null;
}

/** What the plan says it deploys in the environment `environment`. */
export interface EnvironmentDeploy extends PlannedDeploy {
  readonly environment: string;
}

/**
 * What `branch` holds on the origin of the repository this DMS publishes:
 * `null` when origin holds no such branch, as before a first publish, which
 * then deploys it, and `unreachable` when origin does not answer.
 */
async function readBranchTip(
  branch: string,
  origin: OriginRead,
): Promise<PlannedDeploy | "unreachable" | null> {
  const read = await readRepository(cloudSettings().repositoryPath, origin);
  if (read.kind !== "read") return null;
  const { origin: state, releases } = read.snapshot;
  if (state.kind === "unreachable") return "unreachable";
  const commit = originObject(state, branchRef(branch));
  if (commit === undefined) return null;
  const release = releases.find((one) => one.commit === commit);
  return { branch, commit, version: release ? `v${release.number}` : null };
}

/** What the plan says of the deployment it asks AntelopeJS Cloud for. */
export function deployText({ version, branch }: PlannedDeploy): string {
  return `Deploys ${version ?? branch} once its services exist`;
}

/**
 * Whether the plan deploys an environment: AntelopeJS Cloud never built a
 * service of it, or the plan creates one.
 */
export async function plannedDeploy(
  reading: EnvironmentReading,
  origin: OriginRead,
): Promise<PlannedDeploy | null> {
  const creates = reading.lacks.some(
    ({ kind }) => kind === "app" || kind === "dashboard",
  );
  if (reading.branch === null || !(reading.undeployed || creates)) return null;
  const tip = await readBranchTip(reading.branch, origin);
  return tip === "unreachable" ? null : tip;
}

/**
 * What asking AntelopeJS Cloud to build an environment came to: it was asked
 * for `commit` (`started`), had been built already (`existing`), still lacks
 * what it needs to start (`not_ready`), or was not asked because origin does
 * not say what its branch holds (`origin_unreachable`).
 */
export type Deployment =
  | ({ readonly kind: "started" } & PlannedDeploy)
  | {
      readonly kind: "existing" | "not_ready" | typeof ORIGIN_UNREACHABLE;
    };

/**
 * Has AntelopeJS Cloud build the commit the environment's branch holds on
 * origin when it never built a service of the environment, as the services
 * the apply just created are: a push builds only when it moves the branch,
 * and a publish with nothing new is refused. An environment that lacks what
 * it needs to start is not asked, and one whose branch origin does not hold
 * yet is left to its first publish.
 *
 * @returns `null` when there is nothing to ask
 * @throws The `CloudApiError` of a read or of the promotion AntelopeJS Cloud refuses
 */
export async function deployEnvironment(
  api: CloudApi,
  projectId: string,
  environmentId: string,
  expected: Expected,
): Promise<Deployment | null> {
  const reading = await readEnvironment(
    api,
    await readProjectNow(api, projectId),
    environmentId,
    expected,
  );
  if (!reading.undeployed) return { kind: "existing" };
  if (reading.branch === null) return null;
  const target = await readBranchTip(reading.branch, "fresh");
  if (target === null) return null;
  if (target === "unreachable") return { kind: ORIGIN_UNREACHABLE };
  if (blocking(reading.lacks).length > 0) return { kind: "not_ready" };
  await api.environments.promote(projectId, environmentId, {
    commit: target.commit,
  });
  return { kind: "started", ...target };
}
