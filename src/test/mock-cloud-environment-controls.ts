import { z } from "zod";
import type { MockState, Reply } from "./mock-cloud-api";
import {
  type MockDeployment,
  replaceDeployments,
  STATUSES,
  TERMINAL,
} from "./mock-cloud-deployments";
import {
  type CloudEnvironment,
  projectOf,
  pushBranch,
  SEEDED_REPOSITORY,
} from "./mock-cloud-environments";
import { shippedServices } from "./mock-cloud-shipped";

/** When the deployments that `POST /__mock/environments` seeds were made, unless they say. */
const SEEDED_AT = "2026-11-10T08:00:00.000Z";

const deploymentSchema = z.object({
  id: z.string().optional(),
  number: z.number().int(),
  status: z.enum(STATUSES).default("succeeded"),
  commit: z.string().nullable(),
  branch: z.string().nullable().default(null),
  createdAt: z.string().default(SEEDED_AT),
});

type SeededDeployment = z.infer<typeof deploymentSchema>;

function seeded(
  environment: CloudEnvironment,
  { id, number, status, commit, branch, createdAt }: SeededDeployment,
): MockDeployment {
  return {
    id: id ?? `dep-${environment.id}-${number}`,
    number,
    environmentId: environment.id,
    status,
    trigger: commit === null ? "upload" : "push",
    commit,
    branch,
    createdAt,
    finishedAt: TERMINAL.has(status) ? createdAt : null,
    revisions: shippedServices(environment).map(({ id: serviceId }) => ({
      serviceId,
      revisionId: `rev-${serviceId}-${number}`,
      number,
    })),
  };
}

const mockEnvironmentSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    branch: z.string().nullable().default(null),
    url: z.string().nullable().default(null),
    isProtected: z.boolean().default(false),
    serving: deploymentSchema.nullable().default(null),
    target: deploymentSchema.optional(),
    services: z.array(z.string()).default([]),
    repository: z.string().nullable().default(SEEDED_REPOSITORY),
  })
  .transform(
    ({ serving, target, services, repository, ...fields }): MockEnvironment => {
      const environment: CloudEnvironment = {
        ...fields,
        services: services.map((name) => ({
          id: `svc-${fields.id}-${name}`,
          name,
          repository,
        })),
      };
      return {
        environment,
        deployments: [serving, target].flatMap((deployment) =>
          deployment ? [seeded(environment, deployment)] : [],
        ),
      };
    },
  );

interface MockEnvironment {
  readonly environment: CloudEnvironment;
  /** What it served, then what it targets when that differs. */
  readonly deployments: readonly MockDeployment[];
}

function storeEnvironments(
  state: MockState,
  projectId: string,
  parsed: readonly MockEnvironment[],
): void {
  const project = projectOf(state, projectId);
  if (!project) throw new Error(`The mock cloud has no project ${projectId}`);
  const environments = parsed.map(({ environment }) => environment);
  const replaced = new Set(
    [...project.environments, ...environments].map(({ id }) => id),
  );
  project.environments = environments;
  replaceDeployments(
    state.deployments,
    replaced,
    parsed.flatMap(({ deployments }) => deployments),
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
 * defaults: it serves `serving` and targets `target`, `serving` unless it
 * says otherwise, and its services build from `repository`,
 * {@link SEEDED_REPOSITORY} unless it says otherwise, `null` for none.
 */
export type MockEnvironmentInput = z.input<typeof mockEnvironmentSchema>;

/**
 * Sets a project's durable environments and replaces their deployments with
 * what each serves and targets: what `POST /__mock/environments` does.
 */
export function setEnvironments(
  state: MockState,
  projectId: string,
  environments: MockEnvironmentInput[],
): void {
  storeEnvironments(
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
      storeEnvironments(state, projectId, environments);
      return NO_CONTENT;
    },
  ],
  [
    "plan",
    (state, body) => {
      state.environmentsPerProject = environmentControlSchemas.plan.parse(
        JSON.parse(body),
      ).environmentsPerProject;
      return NO_CONTENT;
    },
  ],
  [
    "github",
    (state, body) => {
      state.grantedRepositories = environmentControlSchemas.github.parse(
        JSON.parse(body),
      ).repositories;
      return NO_CONTENT;
    },
  ],
  [
    "fail-next-build",
    (state) => {
      state.deployments.failNextBuild = true;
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
