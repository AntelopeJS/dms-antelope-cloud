import {
  type CloudApi,
  CloudApiError,
  type EnvironmentDetail,
} from "@antelopejs/cloud-sdk";
import {
  conflict,
  type CloudRefusals,
  unprocessable,
} from "../connection/refusals";
import { appOf, serviceRolesOf } from "../environments/roles";

/** The volume the plan gives the app, for the files it keeps on its disk. */
export const FILES_VOLUME = { name: "files", mountPath: "/data/files" };

const LIMITS = "cloud.errors.limits.";

/**
 * What giving an environment's app its volume did: it was attached at
 * `mountPath` (`attached`), the app had one there already (`existing`), the
 * workspace's plan holds no more volume or none that size (`not_on_plan`),
 * or the environment runs no app service or several (`not_one_app`).
 */
export type VolumeOutcome =
  | { readonly kind: "attached" | "existing"; readonly mountPath: string }
  | { readonly kind: "not_on_plan" | "not_one_app" };

/** How a page refuses a failed attach of the app's volume. */
export const VOLUME_REFUSALS: CloudRefusals = {
  missing: unprocessable("unknown_environment"),
  codes: new Map([
    ["cloud.errors.settings.preview_read_only", conflict("preview_read_only")],
  ]),
};

/**
 * Gives an environment's one app a persistent volume for its files, of the
 * smallest size its settings allow, unless it has one. A run after a lost
 * answer finds the volume and reports it.
 *
 * @throws The `CloudApiError` of a read or a write AntelopeJS Cloud refuses,
 * but for a refusal of the plan's volume limits
 */
export async function giveAppVolume(
  api: CloudApi,
  projectId: string,
  environment: EnvironmentDetail,
): Promise<VolumeOutcome> {
  const serviceId = appOf(await serviceRolesOf(api, projectId, environment));
  if (serviceId === null) return { kind: "not_one_app" };
  const { volumes, volumeLimits } = await api.serviceSettings(serviceId);
  const [held] = volumes;
  if (held) return { kind: "existing", mountPath: held.mountPath };
  try {
    await api.attachServiceVolume(serviceId, {
      ...FILES_VOLUME,
      sizeGb: volumeLimits.minGb,
    });
  } catch (error) {
    if (error instanceof CloudApiError && error.code.startsWith(LIMITS)) {
      return { kind: "not_on_plan" };
    }
    throw error;
  }
  return { kind: "attached", mountPath: FILES_VOLUME.mountPath };
}
