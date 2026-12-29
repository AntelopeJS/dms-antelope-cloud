import type {
  EnvironmentDeployment,
  EnvironmentDetail,
} from "@antelopejs/cloud-sdk";
import type { MockEnvironmentInput } from "../mock-cloud";
import type { PipelineCommits } from "./repository";

/** A succeeded deployment numbered `number`, built from `commit`. */
export function deployed(
  number: number,
  commit: string | null = `${number}`.repeat(40).slice(0, 40),
): EnvironmentDeployment {
  return {
    id: `dep-${number}`,
    number,
    status: "succeeded",
    commit,
    branch: null,
    createdAt: "2026-11-10T08:00:00.000Z",
  };
}

/** A durable environment named `name`, live and serving nothing unless `overrides` say so. */
export function environment(
  name: string,
  overrides: Partial<EnvironmentDetail> = {},
): EnvironmentDetail {
  return {
    id: `env-${name}`,
    name,
    branch: `env/${name}`,
    state: "live",
    url: null,
    isProtected: false,
    preview: null,
    serving: null,
    target: null,
    services: [],
    ...overrides,
  };
}

/** A pull-request preview of the environment `sourceId`. */
export function pullRequestPreview(
  number: number,
  sourceId: string,
): EnvironmentDetail {
  return environment(`pr-${number}`, {
    preview: {
      sourceEnvironmentId: sourceId,
      repository: "acme/acme-shop",
      pullRequestNumber: number,
      headBranch: `feature-${number}`,
    },
  });
}

/** A Staging-then-Production pipeline serving the commits `commits` pushed. */
export function stagingThenProduction(
  commits: PipelineCommits,
  production: Partial<MockEnvironmentInput> = {},
  staging = commits.staging,
): MockEnvironmentInput[] {
  return [
    {
      id: "env-staging",
      name: "staging",
      branch: "env/staging",
      serving: { number: 5, commit: staging },
    },
    {
      id: "env-production",
      name: "production",
      branch: "env/production",
      isProtected: true,
      serving: { number: 2, commit: commits.production },
      services: ["web"],
      ...production,
    },
  ];
}
