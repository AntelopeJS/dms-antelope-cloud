import { createHash, randomUUID } from "node:crypto";
import type {
  EnvironmentDeployment,
  EnvironmentDetail,
} from "@antelopejs/cloud-sdk";
import { z } from "zod";
import { slugify } from "../slug";
import type {
  CloudRoute,
  MockProject,
  MockRequest,
  MockState,
  Reply,
} from "./mock-cloud-api";

/** A route of the mock Cloud API that always answers. */
export interface AnsweringRoute extends CloudRoute {
  answer: (state: MockState, request: MockRequest, path: string[]) => Reply;
}

/**
 * What the mock keeps for the environment, repository, onboarding and
 * project-creation routes of the Cloud API.
 */
export interface MockEnvironments {
  /** Each project's environments, by project id, in the order Cloud lists them. */
  byProject: Map<string, EnvironmentDetail[]>;
  /** The repository each project links, as `owner/name`, by project id. */
  repositories: Map<string, string>;
  /**
   * The repository each service builds from, as `owner/name`, by service id.
   * A service it does not hold builds from none, as a CLI upload does.
   */
  sources: Map<string, string>;
  /** How many durable environments a project may hold; `null` for no limit. */
  allowance: number | null;
  /** The repositories the workspace's GitHub installation grants, as `owner/name`. */
  granted: string[];
  /** Whether the build of the next promotion fails. */
  failNextBuild: boolean;
  /** The number of the last deployment the mock made. */
  lastDeployment: number;
}

/** When the deployments the mock is seeded with were made. */
export const SEEDED_AT = "2026-11-10T08:00:00.000Z";
const PREVIEW_COMMIT = "3f9c2e14b8d07a6e5c1f2a9b0d3e4f5a6b7c8d9e";
const PRODUCTION_COMMIT = "a71d09b2c4e6f8a0b1c3d5e7f9a2b4c6d8e0f1a3";
const FIRST_DEPLOYMENT = 10;
const COMMIT_SHA = /^[0-9a-f]{40}$/;
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The repositories the GitHub installation of a mock nobody configured grants. */
export const DEFAULT_GRANTED_REPOSITORIES = ["acme/acme-shop"];

const NOT_FOUND: Reply = { status: 404, body: { error: "not_found" } };
const ACCEPTED: Reply = { status: 200, text: "" };

export function answered(body: Reply["body"]): Reply {
  return { status: 200, body };
}

/** A refusal as Antelope Cloud sends it: its status, and its error code as a JSON string. */
export function refusal(status: number, code: string): Reply {
  return { status, text: JSON.stringify(code) };
}

function deployment(
  number: number,
  commit: string,
  branch: string,
): EnvironmentDeployment {
  return {
    id: `dep-${number}`,
    number,
    status: "succeeded",
    commit,
    branch,
    createdAt: SEEDED_AT,
  };
}

function seededEnvironment(
  name: string,
  serving: EnvironmentDeployment,
  services: string[],
  overrides: Pick<EnvironmentDetail, "url" | "isProtected">,
): EnvironmentDetail {
  return {
    id: `env-${name}`,
    name,
    branch: `env/${name}`,
    state: "live",
    preview: null,
    serving,
    target: serving,
    services: services.map((service) => ({
      id: `svc-${name}-${service}`,
      name: service,
      servingRevisionId: `rev-${name}-${service}`,
      targetRevisionId: `rev-${name}-${service}`,
    })),
    ...overrides,
  };
}

/** The repository the services of the seeded `acme-shop` build from. */
export const SEEDED_REPOSITORY = "acme/acme-shop";

/**
 * The environment state of a mock that nobody configured: `acme-shop` runs
 * Preview and Production, built from {@link SEEDED_REPOSITORY}.
 */
export function defaultEnvironments(): MockEnvironments {
  const seeded = [
    seededEnvironment(
      "preview",
      deployment(3, PREVIEW_COMMIT, "env/preview"),
      ["web"],
      {
        url: "https://acme-shop-preview.example.test",
        isProtected: false,
      },
    ),
    seededEnvironment(
      "production",
      deployment(2, PRODUCTION_COMMIT, "env/production"),
      ["web", "worker"],
      { url: "https://acme-shop.example.test", isProtected: true },
    ),
  ];
  return {
    byProject: new Map([["prj-acme-shop", seeded]]),
    repositories: new Map(),
    sources: new Map(
      seeded.flatMap(({ services }) =>
        services.map(({ id }): [string, string] => [id, SEEDED_REPOSITORY]),
      ),
    ),
    allowance: null,
    granted: [...DEFAULT_GRANTED_REPOSITORIES],
    failNextBuild: false,
    lastDeployment: FIRST_DEPLOYMENT,
  };
}

function projectOf(
  state: MockState,
  projectId: string,
): MockProject | undefined {
  return state.projects.find(({ id }) => id === projectId);
}

/**
 * Stores a project's environments, and lists them in the project as
 * `GET /api/cloud/projects/{id}` answers it.
 */
export function storeEnvironments(
  state: MockState,
  projectId: string,
  environments: EnvironmentDetail[],
): void {
  state.environments.byProject.set(projectId, environments);
  state.projects = state.projects.map((project) =>
    project.id !== projectId
      ? project
      : {
          ...project,
          environments: environments
            .filter(({ preview }) => preview === null)
            .map(({ id, name, services, serving }) => ({
              id,
              name,
              services: services.map((service) => ({
                id: service.id,
                name: service.name,
                status: serving ? "running" : "pending",
                primaryHost: null,
                deployment: null,
              })),
            })),
        },
  );
}

/**
 * The answer of a route below `/api/cloud/projects/{id}`: 404 for a project
 * the mock does not hold, else what `answer` gives with its environments.
 */
export function withProject(
  answer: (
    state: MockState,
    environments: EnvironmentDetail[],
    projectId: string,
    request: { body: string; path: string[] },
  ) => Reply,
): AnsweringRoute["answer"] {
  return (state, request, path) => {
    const [projectId] = path;
    if (!projectOf(state, projectId)) return NOT_FOUND;
    return answer(
      state,
      state.environments.byProject.get(projectId) ?? [],
      projectId,
      { body: request.body, path },
    );
  };
}

const BRANCH = /^[^\s~^:?*[\\]+$/;

function isValidBranch(branch: string): boolean {
  return !branch.endsWith("/") && BRANCH.test(branch);
}

const newEnvironmentSchema = z.object({
  name: z.string(),
  branch: z.string().nullable().optional(),
  cloneFrom: z.string().nullable().optional(),
});

function createEnvironment(
  state: MockState,
  environments: EnvironmentDetail[],
  projectId: string,
  body: string,
): Reply {
  const request = newEnvironmentSchema.parse(JSON.parse(body));
  const name = slugify(request.name);
  if (!SLUG.test(name)) {
    return refusal(400, "cloud.errors.project.invalid_environment_name");
  }
  const branch = request.branch?.trim() ?? "";
  if (branch !== "" && !isValidBranch(branch)) {
    return refusal(400, "cloud.errors.project.invalid_branch");
  }
  const source = environments.find(({ id }) => id === request.cloneFrom);
  if (request.cloneFrom && !source) {
    return refusal(404, "cloud.errors.project.unknown_environment");
  }
  const { allowance } = state.environments;
  const durable = environments.filter(({ preview }) => preview === null);
  if (allowance !== null && durable.length >= allowance) {
    return refusal(409, "cloud.errors.limits.environments_per_project");
  }
  if (environments.some((environment) => environment.name === name)) {
    return refusal(409, "cloud.errors.project.environment_name_taken");
  }
  const id = `env-${randomUUID().slice(0, 8)}`;
  const { sources } = state.environments;
  for (const service of source?.services ?? []) {
    const repository = sources.get(service.id);
    if (repository) sources.set(`svc-${id}-${service.name}`, repository);
  }
  storeEnvironments(state, projectId, [
    ...environments,
    {
      id,
      name,
      branch: branch || null,
      state: "waiting",
      url: null,
      isProtected: false,
      preview: null,
      serving: null,
      target: null,
      services: (source?.services ?? []).map((service) => ({
        id: `svc-${id}-${service.name}`,
        name: service.name,
        servingRevisionId: null,
        targetRevisionId: null,
      })),
    },
  ]);
  return answered({ environmentId: id, name });
}

const promotionSchema = z.union([
  z.object({ commit: z.string().regex(COMMIT_SHA) }).strict(),
  z.object({ branch: z.string().min(1) }).strict(),
]);

function branchTip(branch: string): string {
  return createHash("sha1").update(`tip of ${branch}`).digest("hex");
}

function sameRepository(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

/**
 * The repository a project builds from, as Antelope Cloud names it: the one
 * it links, else the one most of its services build from, `null` for none.
 */
export function projectRepository(
  state: MockState,
  projectId: string,
): string | null {
  const { byProject, repositories, sources } = state.environments;
  const linked = repositories.get(projectId);
  if (linked) return linked;
  const counts = new Map<string, number>();
  for (const { services } of byProject.get(projectId) ?? []) {
    for (const { id } of services) {
      const repository = sources.get(id);
      if (repository) counts.set(repository, (counts.get(repository) ?? 0) + 1);
    }
  }
  const [mostBuilt] = [...counts].sort(([, left], [, right]) => right - left);
  return mostBuilt?.[0] ?? null;
}

function promote(
  state: MockState,
  environment: EnvironmentDetail,
  projectId: string,
  body: string,
): Reply {
  const promotion = promotionSchema.safeParse(JSON.parse(body));
  if (!promotion.success) {
    return refusal(400, "cloud.errors.promotion.invalid");
  }
  const repository = projectRepository(state, projectId);
  if (repository === null) {
    return refusal(409, "cloud.errors.promotion.no_repository");
  }
  const { sources } = state.environments;
  const targets = environment.services.filter(({ id }) => {
    const source = sources.get(id);
    return source !== undefined && sameRepository(source, repository);
  });
  if (targets.length === 0) {
    return refusal(409, "cloud.errors.promotion.no_target_services");
  }
  const commit =
    "commit" in promotion.data
      ? promotion.data.commit
      : branchTip(promotion.data.branch);
  const built = deploy(state, environment, commit);
  return answered({ deploymentId: built.id, commit });
}

function deploy(
  state: MockState,
  environment: EnvironmentDetail,
  commit: string,
): EnvironmentDeployment {
  const environments = state.environments;
  environments.lastDeployment += 1;
  const number = environments.lastDeployment;
  const built: EnvironmentDeployment = {
    id: `dep-${number}`,
    number,
    status: environments.failNextBuild ? "failed" : "succeeded",
    commit,
    branch: environment.branch,
    createdAt: new Date().toISOString(),
  };
  environments.failNextBuild = false;
  environment.target = built;
  if (built.status === "succeeded") {
    environment.serving = built;
    environment.state = "live";
  }
  return built;
}

/**
 * Deploys `commit` on every environment, of every project, that tracks
 * `branch`: what GitHub's push webhook makes Antelope Cloud do.
 */
export function pushBranch(
  state: MockState,
  branch: string,
  commit: string,
): void {
  for (const environments of state.environments.byProject.values()) {
    for (const environment of environments) {
      if (environment.branch === branch) deploy(state, environment, commit);
    }
  }
}

function deleteEnvironment(
  state: MockState,
  environments: EnvironmentDetail[],
  projectId: string,
  environmentId: string,
): Reply {
  const environment = environments.find(({ id }) => id === environmentId);
  if (!environment) return NOT_FOUND;
  if (environment.isProtected) {
    return refusal(409, "cloud.errors.project.environment_protected");
  }
  storeEnvironments(
    state,
    projectId,
    environments.filter(
      ({ id, preview }) =>
        id !== environmentId && preview?.sourceEnvironmentId !== environmentId,
    ),
  );
  return ACCEPTED;
}

function withEnvironment(
  answer: (
    state: MockState,
    environment: EnvironmentDetail,
    environments: EnvironmentDetail[],
    projectId: string,
    body: string,
  ) => Reply,
): AnsweringRoute["answer"] {
  return withProject((state, environments, projectId, { body, path }) => {
    const environment = environments.find(({ id }) => id === path[1]);
    if (!environment) return NOT_FOUND;
    return answer(state, environment, environments, projectId, body);
  });
}

export const PROJECT_PATH = String.raw`^\/api\/cloud\/projects\/([^/]+)`;
const ENVIRONMENT = String.raw`${PROJECT_PATH}\/environments\/([^/]+)`;

export const ENVIRONMENT_ROUTES: AnsweringRoute[] = [
  {
    method: "GET",
    path: new RegExp(String.raw`${PROJECT_PATH}\/environments$`),
    answer: withProject((_state, environments) => answered({ environments })),
  },
  {
    method: "POST",
    path: new RegExp(String.raw`${PROJECT_PATH}\/environments$`),
    answer: withProject((state, environments, projectId, { body }) =>
      createEnvironment(state, environments, projectId, body),
    ),
  },
  {
    method: "GET",
    path: new RegExp(`${ENVIRONMENT}$`),
    answer: withEnvironment((_state, environment) => answered(environment)),
  },
  {
    method: "POST",
    path: new RegExp(String.raw`${ENVIRONMENT}\/promotion$`),
    answer: withEnvironment(
      (state, environment, _environments, projectId, body) =>
        promote(state, environment, projectId, body),
    ),
  },
  {
    method: "POST",
    path: new RegExp(String.raw`${ENVIRONMENT}\/deletion$`),
    answer: withEnvironment((state, environment, environments, projectId) =>
      deleteEnvironment(state, environments, projectId, environment.id),
    ),
  },
];
