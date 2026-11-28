import { z } from "zod";
import type { MockRequest, MockState, Reply } from "./mock-cloud-api";
import {
  type AnsweringRoute,
  type CloudEnvironment,
  type CloudProject,
  type CloudService,
  PROJECT_PATH,
  projectOf,
} from "./mock-cloud-environments";
import { openAddress, type ServiceRoute } from "./mock-cloud-services";
import { settingsVolumes, VOLUME_LIMITS } from "./mock-cloud-volumes";

/**
 * How the mock answers what builds a service: its Dockerfile, as AntelopeJS
 * Cloud answers it (`named`); settings without that field, as an AntelopeJS
 * Cloud that does not know it yet answers them (`omitted`); or a refusal of
 * the read (`refused`).
 */
export type DockerfileAnswers = "named" | "omitted" | "refused";

/** A service of the mock, as its `servicesOf` control answers it. */
export interface MockService {
  readonly environment: string;
  readonly service: string;
  /** The repository it builds from, as `owner/name`: `null` for none. */
  readonly repository: string | null;
  /** The Dockerfile that builds it, `null` for none. */
  readonly dockerfilePath: string | null;
}

/** How a service of the mock is reached. */
export interface MockServiceNetwork {
  readonly environment: string;
  readonly service: string;
  /** The port it listens on, `null` for none. */
  readonly port: number | null;
  /** Whether the internet reaches it. */
  readonly isPublic: boolean;
}

const MIN_PORT = 1024;
const MAX_PORT = 65_535;
const NOT_FOUND: Reply = { status: 404, body: { error: "not_found" } };

function refused(status: number, code: string): Reply {
  return { status, text: JSON.stringify(code) };
}

/**
 * The host a service answers on, `null` when the internet does not reach it:
 * the environment's address for its first open service, as AntelopeJS Cloud
 * names an environment after it, and a host of its own for any other.
 */
export function serviceHost(
  state: MockState,
  project: CloudProject,
  environment: CloudEnvironment,
  service: CloudService,
): string | null {
  const { open } = state.network;
  if (!open.has(service.id)) return null;
  const first = environment.services.find(({ id }) => open.has(id));
  const address =
    first?.id === service.id
      ? openAddress(project.slug, environment.name)
      : openAddress(`${project.slug}-${service.name}`, environment.name);
  return new URL(address).host;
}

function located(
  state: MockState,
  serviceId: string,
): CloudService | undefined {
  for (const { environments } of state.projects) {
    for (const { services } of environments) {
      const service = services.find(({ id }) => id === serviceId);
      if (service) return service;
    }
  }
  return undefined;
}

function sourceOf(service: CloudService, answers: DockerfileAnswers): object {
  const source = {
    type: service.repository === null ? "upload" : "repository",
    repository: service.repository,
  };
  return answers === "omitted"
    ? source
    : { ...source, dockerfilePath: service.dockerfilePath ?? null };
}

function settings(state: MockState, serviceId: string): Reply {
  const service = located(state, serviceId);
  if (!service) return NOT_FOUND;
  const { dockerfileAnswers } = state.network;
  if (dockerfileAnswers === "refused") {
    return refused(403, "cloud.errors.access.forbidden");
  }
  return {
    status: 200,
    body: {
      serviceId,
      source: sourceOf(service, dockerfileAnswers),
      scaling: {
        bounds: { replicas: { min: 1, max: 1 }, cpu: 1, memory: 1 },
        replicaLimit: 1,
        pricing: null,
      },
      volumes: settingsVolumes(state, serviceId),
      volumeLimits: VOLUME_LIMITS,
    },
  };
}

/** The Cloud API route that reads the settings of a service. */
export const SETTINGS_ROUTES: ServiceRoute[] = [
  {
    method: "GET",
    path: /^\/api\/cloud\/services\/([^/]+)\/settings$/,
    answer: (state, _request, [serviceId]) => settings(state, serviceId),
  },
];

const newServiceSchema = z.object({
  name: z.string().min(1),
  appName: z.string().min(1),
  source: z.discriminatedUnion("type", [
    z.object({ type: z.literal("upload") }),
    z.object({
      type: z.literal("repository"),
      repository: z.string(),
      branch: z.string().nullable().optional(),
      dockerfilePath: z.string().nullable().optional(),
    }),
  ]),
  port: z.number().nullable().optional(),
  isPublic: z.boolean().optional(),
});

type NewService = z.infer<typeof newServiceSchema>;

function isAppNameTaken(state: MockState, appName: string): boolean {
  return state.projects.some(({ environments }) =>
    environments.some(({ services }) =>
      services.some((service) => service.appName === appName),
    ),
  );
}

/** Why the mock refuses a creation, `null` when it accepts it. */
function creationRefusal(
  state: MockState,
  environment: CloudEnvironment,
  { name, appName, source, port, isPublic }: NewService,
): Reply | null {
  if (environment.services.some((service) => service.name === name)) {
    return refused(409, "cloud.errors.settings.service_name_taken");
  }
  if (isAppNameTaken(state, appName)) {
    return refused(409, "cloud.errors.services.app_name_taken");
  }
  const isGranted =
    source.type !== "repository" ||
    state.grantedRepositories.some(
      (granted) => granted.toLowerCase() === source.repository.toLowerCase(),
    );
  if (!isGranted) {
    return refused(403, "cloud.errors.projects.repository_not_granted");
  }
  const hasPort = port !== null && port !== undefined;
  if (hasPort && (port < MIN_PORT || port > MAX_PORT)) {
    return refused(400, "cloud.errors.settings.invalid_port");
  }
  if (isPublic === true && !hasPort) {
    return refused(400, "cloud.errors.settings.public_needs_port");
  }
  const { exposureRefusal } = state.network;
  return isPublic === true && exposureRefusal !== null
    ? refused(409, exposureRefusal)
    : null;
}

function createService(
  state: MockState,
  project: CloudProject,
  environment: CloudEnvironment,
  body: string,
): Reply {
  const request = newServiceSchema.parse(JSON.parse(body));
  const refusal = creationRefusal(state, environment, request);
  if (refusal) return refusal;
  const { name, appName, source, port, isPublic } = request;
  const id = `svc-${environment.id}-${name}`;
  const service: CloudService = {
    id,
    name,
    appName,
    repository: source.type === "repository" ? source.repository : null,
    dockerfilePath:
      source.type === "repository" ? (source.dockerfilePath ?? null) : null,
  };
  if (port !== null && port !== undefined) state.network.ports.set(id, port);
  if (isPublic === true) state.network.open.add(id);
  project.environments = project.environments.map((one) =>
    one.id === environment.id
      ? {
          ...one,
          url:
            one.url ??
            (isPublic === true ? openAddress(project.slug, one.name) : null),
          services: [...one.services, service],
        }
      : one,
  );
  return { status: 200, body: { serviceId: id, name, appName } };
}

function answer(state: MockState, request: MockRequest, path: string[]): Reply {
  const project = projectOf(state, path[0]);
  const environment = project?.environments.find(({ id }) => id === path[1]);
  if (!project || !environment) return NOT_FOUND;
  return createService(state, project, environment, request.body);
}

/** The Cloud API route that creates a service in an environment. */
export const SERVICE_CREATION_ROUTES: AnsweringRoute[] = [
  {
    method: "POST",
    path: new RegExp(
      String.raw`${PROJECT_PATH}\/environments\/([^/]+)\/services$`,
    ),
    answer,
  },
];
