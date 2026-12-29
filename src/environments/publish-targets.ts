import type { EnvironmentDetail } from "@antelopejs/cloud-sdk";
import { environmentBranch } from "../git/refs";
import { invalidInput, type Refusal } from "../git/refusal";
import { isPromotedOnly } from "../git/versions";
import { environmentLabel, pipelineOf, promotionRoute } from "./pipeline";

const ENVIRONMENT_FIELD = "environment";
const PROMOTED_ONLY = "Production only receives promoted versions.";

function hasStageBeforeProduction(
  environments: readonly EnvironmentDetail[],
): boolean {
  return pipelineOf(environments).stages.some(
    ({ name }) => !isPromotedOnly(name),
  );
}

/**
 * The environments of a project a publish may move, by name: the pipeline's
 * stages in their order, then the others. Each one alone builds its own
 * `env/<name>` branch, the branch a publish pushes and AntelopeJS Cloud
 * deploys. Production takes promoted versions only once the project has a
 * stage before it; without one, it takes publishes.
 */
export function publishTargetNames(
  environments: readonly EnvironmentDetail[],
): string[] {
  const { stages, others } = pipelineOf(environments);
  const isProductionPromoted = hasStageBeforeProduction(environments);
  return [...stages, ...others]
    .filter(
      (environment) =>
        promotionRoute(environment, environments).kind === "push",
    )
    .filter(({ name }) => !isPromotedOnly(name) || !isProductionPromoted)
    .map(({ name }) => name);
}

function projectRefusal(
  environments: readonly EnvironmentDetail[],
  name: string,
): Refusal | null {
  if (publishTargetNames(environments).includes(name)) return null;
  const label = environmentLabel(name);
  const isInProject = environments.some(
    (environment) => environment.preview === null && environment.name === name,
  );
  if (!isInProject) {
    return invalidInput(
      ENVIRONMENT_FIELD,
      `This project has no ${label} environment on AntelopeJS Cloud. Create it on the Environments page, or choose another environment.`,
    );
  }
  if (isPromotedOnly(name) && hasStageBeforeProduction(environments)) {
    return invalidInput(ENVIRONMENT_FIELD, PROMOTED_ONLY);
  }
  return invalidInput(
    ENVIRONMENT_FIELD,
    `AntelopeJS Cloud does not deploy ${label} from a branch of its own named ${environmentBranch(name)}, so a publish does not reach it. Choose another environment.`,
  );
}

/**
 * Why a publish to the environment `name` is refused, `null` when it may
 * run. With the linked project's `environments`, only its
 * {@link publishTargetNames} are accepted. Without them, for a DMS that
 * publishes no project or whose project AntelopeJS Cloud did not answer for,
 * any environment but production is.
 */
export function publishTargetRefusal(
  environments: readonly EnvironmentDetail[] | undefined,
  name: string,
): Refusal | null {
  if (environments !== undefined) return projectRefusal(environments, name);
  return isPromotedOnly(name)
    ? invalidInput(ENVIRONMENT_FIELD, PROMOTED_ONLY)
    : null;
}
