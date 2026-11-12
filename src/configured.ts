import type { AntelopeCloudConfig } from "./config";

/**
 * What the module prints, once, at startup when the project gave it no
 * `secretKey`.
 */
export const NOT_CONFIGURED_NOTICE =
  "No secretKey is configured, so AntelopeJS Cloud publishing is not running on this instance: " +
  "it adds no page and no route, and stores nothing. This is expected on a deployed instance, " +
  "which has no git work tree to publish and must not hold an AntelopeJS Cloud token. " +
  "Set the secretKey option where the project is published from.";

/**
 * Whether the project configured the module: it gave it a `secretKey`. A key
 * left out, or empty as an unset environment variable often reads, means the
 * module does not run on this instance. A key that is set and too short is a
 * mistake, and the options parser refuses it.
 *
 * This file imports nothing at runtime: `frontend-module.ts` reads it, and
 * `ajs dms` loads that file without the backend.
 */
export function isCloudModuleConfigured(
  config: Pick<AntelopeCloudConfig, "secretKey"> | null | undefined,
): boolean {
  const secretKey: unknown = config?.secretKey;
  return secretKey !== undefined && secretKey !== null && secretKey !== "";
}
