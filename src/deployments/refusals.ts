/** Why AntelopeJS Cloud ended a deployment whose build did not fail, in words a page shows. */
export interface DeploymentRefusal {
  /** One sentence, without its final period. */
  readonly summary: string;
  /** AntelopeJS Cloud failed, not the project: deploying the same commit again is the way out. */
  readonly platform: boolean;
}

const REFUSALS: ReadonlyMap<string, DeploymentRefusal> = new Map([
  [
    "cloud.errors.builds.missing_port",
    {
      summary:
        "The service has no port, so AntelopeJS Cloud can neither route to it nor check it. Set its port in the AntelopeJS Cloud console, then deploy again",
      platform: false,
    },
  ],
  [
    "cloud.errors.builds.settlement_failed",
    {
      summary: "The image was built, and AntelopeJS Cloud could not deploy it",
      platform: true,
    },
  ],
  [
    "cloud.errors.builds.workflow_missing",
    {
      summary: "AntelopeJS Cloud lost the build before it reported its result",
      platform: true,
    },
  ],
]);

/**
 * The refusal AntelopeJS Cloud names with `key` on a failed deployment, or
 * `null` for a key this module has no words for: the page then says the step
 * the deployment stopped at, and nothing it would have to guess.
 */
export function deploymentRefusal(
  key: string | undefined,
): DeploymentRefusal | null {
  return (key === undefined ? undefined : REFUSALS.get(key)) ?? null;
}
