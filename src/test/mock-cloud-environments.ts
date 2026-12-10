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
import {
  deploy,
  environmentDeployments,
  findDeployment,
  type MockDeployment,
  type MockDeploymentState,
  TERMINAL,
} from "./mock-cloud-deployments";
import { copyNetwork, openAddress } from "./mock-cloud-services";
import { shippedServices } from "./mock-cloud-shipped";
import { copyVariables } from "./mock-cloud-variables";

/** A route of the mock Cloud API that always answers. */
export interface AnsweringRoute extends CloudRoute {
  answer: (state: MockState, request: MockRequest, path: string[]) => Reply;
}

/** A service of an environment, and the repository it builds from. */
export interface CloudService {
  readonly id: string;
  readonly name: string;
  /** The repository it builds from, as `owner/name`: `null` for none, as a CLI upload does. */
  readonly repository: string | null;
  /** The Dockerfile that builds it, inside its repository: absent or `null` for none. */
  readonly dockerfilePath?: string | null;
  /** The application name it was created under, which no other service may take. */
  readonly appName?: string;
  /** A managed database: a service of its environment that no deployment ever ships a revision to. */
  readonly managed?: boolean;
}

/**
 * A durable environment as the mock holds it. What it serves and targets, its
 * state and its services' revisions follow from its deployments in
 * `MockState.deployments`.
 */
export interface CloudEnvironment {
  readonly id: string;
  readonly name: string;
  readonly branch: string | null;
  readonly url: string | null;
  readonly isProtected: boolean;
  readonly services: readonly CloudService[];
}

/** A project of the mock's workspace and its environments, in the order Cloud lists them. */
export interface CloudProject {
  readonly id: string;
  readonly slug: string;
  readonly status: string;
  readonly region: string;
  /** The repository it links, as `owner/name`: `null` for none. */
  repository: string | null;
  environments: CloudEnvironment[];
}

const COMMIT_SHA = /^[0-9a-f]{40}$/;
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The repositories the GitHub installation of a mock nobody configured grants. */
export const DEFAULT_GRANTED_REPOSITORIES = ["acme/acme-shop"];

/** The repository the services of the seeded `acme-shop` build from. */
export const SEEDED_REPOSITORY = "acme/acme-shop";

const NOT_FOUND: Reply = { status: 404, body: { error: "not_found" } };
const ACCEPTED: Reply = { status: 200, text: "" };

export function answered(body: Reply["body"]): Reply {
  return { status: 200, body };
}

/** A refusal as AntelopeJS Cloud sends it: its status, and its error code as a JSON string. */
export function refusal(status: number, code: string): Reply {
  return { status, text: JSON.stringify(code) };
}

/**
 * The projects `projects` lists, as the mock holds them: each environment
 * builds `env/<name>`, `production` is protected, and every service builds
 * from {@link SEEDED_REPOSITORY}.
 */
export function cloudProjects(
  projects: readonly MockProject[],
): CloudProject[] {
  return projects.map(({ environments, ...project }) => ({
    ...project,
    repository: null,
    environments: environments.map(({ id, name, services }) => ({
      id,
      name,
      branch: `env/${name}`,
      url: `https://${name}.acme-shop.example.test`,
      isProtected: name === "production",
      services: services.map((service) => ({
        id: service.id,
        name: service.name,
        repository: SEEDED_REPOSITORY,
      })),
    })),
  }));
}

export function projectOf(
  state: MockState,
  projectId: string,
): CloudProject | undefined {
  return state.projects.find(({ id }) => id === projectId);
}

function summary(
  deployment: MockDeployment | undefined,
): EnvironmentDeployment | null {
  if (!deployment) return null;
  const { id, number, status, commit, branch, createdAt } = deployment;
  return { id, number, status, commit, branch, createdAt };
}

function environmentState(
  deployments: MockDeploymentState,
  environment: CloudEnvironment,
  target: MockDeployment | undefined,
): EnvironmentDetail["state"] {
  if (environment.services.some(({ id }) => deployments.sleeping.has(id))) {
    return "sleep";
  }
  if (!target) return "waiting";
  if (!TERMINAL.has(target.status)) return "build";
  return deployments.serving.has(environment.id) ? "live" : "failed";
}

/**
 * An environment as the Cloud API answers it: it serves the last deployment
 * that went live and targets the latest one.
 */
export function environmentDetail(
  deployments: MockDeploymentState,
  environment: CloudEnvironment,
): EnvironmentDetail {
  const [target] = environmentDeployments(deployments, environment.id);
  const serving = findDeployment(
    deployments,
    deployments.serving.get(environment.id) ?? "",
  );
  return {
    id: environment.id,
    name: environment.name,
    branch: environment.branch,
    state: environmentState(deployments, environment, target),
    url: environment.url,
    isProtected: environment.isProtected,
    preview: null,
    serving: summary(serving),
    target: summary(target),
    services: environment.services.map(({ id, name }) => {
      const running = deployments.desired.get(id) ?? null;
      const shipped = target?.revisions.find((one) => one.serviceId === id);
      return {
        id,
        name,
        servingRevisionId: running,
        targetRevisionId: shipped?.revisionId ?? running,
      };
    }),
  };
}

/**
 * The answer of a route below `/api/cloud/projects/{id}`: 404 for a project
 * the mock does not hold, else what `answer` gives for it.
 */
export function withProject(
  answer: (
    state: MockState,
    project: CloudProject,
    request: { body: string; path: string[] },
  ) => Reply,
): AnsweringRoute["answer"] {
  return (state, request, path) => {
    const project = projectOf(state, path[0]);
    if (!project) return NOT_FOUND;
    return answer(state, project, { body: request.body, path });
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
  project: CloudProject,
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
  const { environments } = project;
  const source = environments.find(({ id }) => id === request.cloneFrom);
  if (request.cloneFrom && !source) {
    return refusal(404, "cloud.errors.project.unknown_environment");
  }
  const allowance = state.environmentsPerProject;
  if (allowance !== null && environments.length >= allowance) {
    return refusal(409, "cloud.errors.limits.environments_per_project");
  }
  if (environments.some((environment) => environment.name === name)) {
    return refusal(409, "cloud.errors.project.environment_name_taken");
  }
  const id = `env-${randomUUID().slice(0, 8)}`;
  const copies = (source?.services ?? []).map(
    (service) => [service, `svc-${id}-${service.name}`] as const,
  );
  const isOpen = copyNetwork(
    state.network,
    copies.map(([service, copy]) => [service.id, copy]),
  );
  copyVariables(
    state.variables,
    new Map(copies.map(([service, copy]) => [service.id, copy])),
  );
  const sourceResources = state.resources.resources.get(source?.id ?? "") ?? [];
  if (sourceResources.length > 0) {
    const copiedResources = sourceResources.map((resource) => ({
      ...resource,
      serviceId: `svc-${id}-${resource.name}`,
    }));
    state.resources.resources.set(id, copiedResources);
    for (const { serviceId } of copiedResources) {
      state.resources.undelivered.add(serviceId);
    }
  }
  project.environments = [
    ...environments,
    {
      id,
      name,
      branch: branch || null,
      url: isOpen ? openAddress(project.slug, name) : null,
      isProtected: false,
      services: copies.map(([service, copy]) => ({
        ...service,
        id: copy,
        appName: undefined,
      })),
    },
  ];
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
 * The repository a project builds from, as AntelopeJS Cloud names it: the one
 * it links, else the one most of its services build from, `null` for none.
 */
export function projectRepository(project: CloudProject): string | null {
  if (project.repository) return project.repository;
  const counts = new Map<string, number>();
  for (const { services } of project.environments) {
    for (const { repository } of services) {
      if (repository) counts.set(repository, (counts.get(repository) ?? 0) + 1);
    }
  }
  const [mostBuilt] = [...counts].sort(([, left], [, right]) => right - left);
  return mostBuilt?.[0] ?? null;
}

function promote(
  state: MockState,
  project: CloudProject,
  environment: CloudEnvironment,
  body: string,
): Reply {
  const promotion = promotionSchema.safeParse(JSON.parse(body));
  if (!promotion.success) {
    return refusal(400, "cloud.errors.promotion.invalid");
  }
  const repository = projectRepository(project);
  if (repository === null) {
    return refusal(409, "cloud.errors.promotion.no_repository");
  }
  const targets = environment.services.filter(
    (service) =>
      service.repository !== null &&
      sameRepository(service.repository, repository),
  );
  if (targets.length === 0) {
    return refusal(409, "cloud.errors.promotion.no_target_services");
  }
  const commit =
    "commit" in promotion.data
      ? promotion.data.commit
      : branchTip(promotion.data.branch);
  const built = deploy(state.deployments, {
    environmentId: environment.id,
    branch: environment.branch,
    serviceIds: targets.map(({ id }) => id),
    commit,
    trigger: "promotion",
  });
  return answered({ deploymentId: built.id, commit });
}

/**
 * Deploys `commit` on every environment, of every project, that tracks
 * `branch`: what GitHub's push webhook makes AntelopeJS Cloud do.
 */
export function pushBranch(
  state: MockState,
  branch: string,
  commit: string,
): void {
  for (const { environments } of state.projects) {
    for (const environment of environments) {
      if (environment.branch !== branch) continue;
      deploy(state.deployments, {
        environmentId: environment.id,
        branch,
        serviceIds: shippedServices(environment).map(({ id }) => id),
        commit,
        trigger: "push",
      });
    }
  }
}

function deleteEnvironment(
  project: CloudProject,
  environment: CloudEnvironment,
): Reply {
  if (environment.isProtected) {
    return refusal(409, "cloud.errors.project.environment_protected");
  }
  project.environments = project.environments.filter(
    ({ id }) => id !== environment.id,
  );
  return ACCEPTED;
}

function withEnvironment(
  answer: (
    state: MockState,
    project: CloudProject,
    environment: CloudEnvironment,
    body: string,
  ) => Reply,
): AnsweringRoute["answer"] {
  return withProject((state, project, { body, path }) => {
    const environment = project.environments.find(({ id }) => id === path[1]);
    if (!environment) return NOT_FOUND;
    return answer(state, project, environment, body);
  });
}

export const PROJECT_PATH = String.raw`^\/api\/cloud\/projects\/([^/]+)`;
const ENVIRONMENT = String.raw`${PROJECT_PATH}\/environments\/([^/]+)`;

/** The Cloud API routes of a project's environments. */
export const ENVIRONMENT_ROUTES: AnsweringRoute[] = [
  {
    method: "GET",
    path: new RegExp(String.raw`${PROJECT_PATH}\/environments$`),
    answer: withProject(({ deployments }, { environments }) =>
      answered({
        environments: environments.map((environment) =>
          environmentDetail(deployments, environment),
        ),
      }),
    ),
  },
  {
    method: "POST",
    path: new RegExp(String.raw`${PROJECT_PATH}\/environments$`),
    answer: withProject((state, project, { body }) =>
      createEnvironment(state, project, body),
    ),
  },
  {
    method: "GET",
    path: new RegExp(`${ENVIRONMENT}$`),
    answer: withEnvironment(({ deployments }, _project, environment) =>
      answered(environmentDetail(deployments, environment)),
    ),
  },
  {
    method: "POST",
    path: new RegExp(String.raw`${ENVIRONMENT}\/promotion$`),
    answer: withEnvironment((state, project, environment, body) =>
      promote(state, project, environment, body),
    ),
  },
  {
    method: "POST",
    path: new RegExp(String.raw`${ENVIRONMENT}\/deletion$`),
    answer: withEnvironment((_state, project, environment) =>
      deleteEnvironment(project, environment),
    ),
  },
];
