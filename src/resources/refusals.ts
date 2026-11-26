import type { NullPrototype } from "../null-prototype";
import type { ResourcePlanRefusal } from "@antelopejs/cloud-sdk";

/**
 * How each reason AntelopeJS Cloud refuses a plan reads here: `key` is the end
 * of both the key of its text in the module's catalog,
 * `dms_antelope_cloud.errors.resources.<key>`, and of the error key the
 * Cloud apply answers it with, `cloud.errors.resources.<key>`.
 */
export const PLAN_REFUSALS: NullPrototype<
  Record<ResourcePlanRefusal, { readonly key: string }>
> = {
  __proto__: null,
  preview_environment: { key: "preview_environment" },
  services_per_environment: { key: "over_service_limit" },
  databases_per_environment: { key: "over_database_limit" },
};

const REFUSALS: readonly ResourcePlanRefusal[] = [
  "preview_environment",
  "services_per_environment",
  "databases_per_environment",
];

const MODULE_KEY_PREFIX = "dms_antelope_cloud.errors.resources.";
const CLOUD_KEY_PREFIX = "cloud.errors.resources.";

/** The i18n key, with its `$`, of the text that explains a refused plan. */
export function refusalMessageKey(refusal: ResourcePlanRefusal): string {
  return `$${MODULE_KEY_PREFIX}${PLAN_REFUSALS[refusal].key}`;
}

/** The refusal a Cloud apply answered 409 with, `undefined` for another error key. */
export function refusalOfCloudKey(
  cloudKey: string,
): ResourcePlanRefusal | undefined {
  return REFUSALS.find(
    (refusal) =>
      `${CLOUD_KEY_PREFIX}${PLAN_REFUSALS[refusal].key}` === cloudKey,
  );
}
