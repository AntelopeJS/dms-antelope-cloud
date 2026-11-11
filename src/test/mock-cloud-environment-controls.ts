import type { EnvironmentDetail } from "@antelopejs/cloud-sdk";
import { z } from "zod";
import type { MockState, Reply } from "./mock-cloud-api";
import {
  pushBranch,
  SEEDED_AT,
  SEEDED_REPOSITORY,
  storeEnvironments,
} from "./mock-cloud-environments";

const deploymentSchema = z
  .object({
    id: z.string().optional(),
    number: z.number().int(),
    status: z
      .enum([
        "queued",
        "building",
        "checking",
        "switching",
        "succeeded",
        "failed",
        "cancelled",
      ])
      .default("succeeded"),
    commit: z.string().nullable(),
    branch: z.string().nullable().default(null),
    createdAt: z.string().default(SEEDED_AT),
  })
  .transform(({ id, ...rest }) => ({
    ...rest,
    id: id ?? `dep-${rest.number}`,
  }));

const mockEnvironmentSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    branch: z.string().nullable().default(null),
    state: z
      .enum(["live", "build", "waiting", "sleep", "failed", "unknown"])
      .default("live"),
    url: z.string().nullable().default(null),
    isProtected: z.boolean().default(false),
    serving: deploymentSchema.nullable().default(null),
    target: deploymentSchema.nullable().optional(),
    services: z.array(z.string()).default([]),
    repository: z.string().nullable().default(SEEDED_REPOSITORY),
  })
  .transform(
    ({ target, services, repository, ...environment }): MockEnvironment => ({
      environment: {
        ...environment,
        preview: null,
        target: target === undefined ? environment.serving : target,
        services: services.map((name) => ({
          id: `svc-${environment.id}-${name}`,
          name,
          servingRevisionId: null,
          targetRevisionId: null,
        })),
      },
      repository,
    }),
  );

interface MockEnvironment {
  readonly environment: EnvironmentDetail;
  /** The repository its services build from: `null` for none. */
  readonly repository: string | null;
}

function storeMockEnvironments(
  state: MockState,
  projectId: string,
  parsed: readonly MockEnvironment[],
): void {
  for (const { environment, repository } of parsed) {
    for (const { id } of environment.services) {
      if (repository === null) state.environments.sources.delete(id);
      else state.environments.sources.set(id, repository);
    }
  }
  storeEnvironments(
    state,
    projectId,
    parsed.map(({ environment }) => environment),
  );
}

/** The bodies the environment control routes take. */
export const environmentControlSchemas = {
  environments: z.object({
    projectId: z.string(),
    environments: z.array(mockEnvironmentSchema),
  }),
  plan: z.object({
    environmentsPerProject: z.number().int().min(0).nullable(),
  }),
  github: z.object({ repositories: z.array(z.string()) }),
  push: z.object({ branch: z.string(), commit: z.string() }),
};

/**
 * A durable environment as `POST /__mock/environments` takes it, before its
 * defaults: its services build from `repository`, {@link SEEDED_REPOSITORY}
 * unless it says otherwise, `null` for none.
 */
export type MockEnvironmentInput = z.input<typeof mockEnvironmentSchema>;

/** Sets a project's durable environments: what `POST /__mock/environments` does. */
export function setEnvironments(
  state: MockState,
  projectId: string,
  environments: MockEnvironmentInput[],
): void {
  storeMockEnvironments(
    state,
    projectId,
    environments.map((environment) => mockEnvironmentSchema.parse(environment)),
  );
}

const NO_CONTENT: Reply = { status: 204 };

/**
 * The control routes of the environment state, by the name each takes below
 * `/__mock/`: all are `POST`.
 */
export const ENVIRONMENT_CONTROLS: [
  string,
  (state: MockState, body: string) => Reply,
][] = [
  [
    "environments",
    (state, body) => {
      const { projectId, environments } =
        environmentControlSchemas.environments.parse(JSON.parse(body));
      storeMockEnvironments(state, projectId, environments);
      return NO_CONTENT;
    },
  ],
  [
    "plan",
    (state, body) => {
      state.environments.allowance = environmentControlSchemas.plan.parse(
        JSON.parse(body),
      ).environmentsPerProject;
      return NO_CONTENT;
    },
  ],
  [
    "github",
    (state, body) => {
      state.environments.granted = environmentControlSchemas.github.parse(
        JSON.parse(body),
      ).repositories;
      return NO_CONTENT;
    },
  ],
  [
    "fail-next-build",
    (state) => {
      state.environments.failNextBuild = true;
      return NO_CONTENT;
    },
  ],
  [
    "push",
    (state, body) => {
      const { branch, commit } = environmentControlSchemas.push.parse(
        JSON.parse(body),
      );
      pushBranch(state, branch, commit);
      return NO_CONTENT;
    },
  ],
];
