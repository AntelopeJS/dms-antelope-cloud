import { z } from "zod";
import type { MockState, Reply } from "./mock-cloud-api";
import type { SignedInRoute } from "./mock-cloud-deployment-routes";
import type { CloudService } from "./mock-cloud-environments";
import type { DockerfileAnswers } from "./mock-cloud-service-settings";
import type { MockVolume } from "./mock-cloud-volumes";

/** What the mock remembers of how its services are reached. */
export interface NetworkState {
  /** The port each service listens on, by service id: no entry for none. */
  ports: Map<string, number>;
  /** The services open to the internet, by id. */
  open: Set<string>;
  /** The error code every opening is refused with, `null` to accept them. */
  exposureRefusal: string | null;
  /** How the settings of a service answer what builds it. */
  dockerfileAnswers: DockerfileAnswers;
  /** The volume each service mounts, by service id: no entry for none. */
  volumes: Map<string, MockVolume>;
  /** The error code every volume is refused with, `null` to accept them. */
  volumeRefusal: string | null;
}

export function defaultNetwork(): NetworkState {
  return {
    ports: new Map(),
    open: new Set(),
    exposureRefusal: null,
    dockerfileAnswers: "named",
    volumes: new Map(),
    volumeRefusal: null,
  };
}

const MIN_PORT = 1024;
const MAX_PORT = 65_535;
const ACCEPTED: Reply = { status: 200, text: "" };

function refused(status: number, code: string): Reply {
  return { status, text: JSON.stringify(code) };
}

const UNKNOWN_SERVICE = refused(404, "cloud.errors.settings.unknown_service");
const NEEDS_PORT = refused(409, "cloud.errors.settings.public_needs_port");

interface Located {
  readonly projectId: string;
  readonly environmentId: string;
  readonly service: CloudService;
  readonly serviceIds: readonly string[];
}

/** Finds a service by id across the mock's projects and environments. */
export function locate(
  state: MockState,
  serviceId: string,
): Located | undefined {
  for (const project of state.projects) {
    for (const environment of project.environments) {
      const service = environment.services.find(({ id }) => id === serviceId);
      if (service) {
        return {
          projectId: project.id,
          environmentId: environment.id,
          service,
          serviceIds: environment.services.map(({ id }) => id),
        };
      }
    }
  }
  return undefined;
}

/** The address the mock gives an environment that has an open service. */
export function openAddress(slug: string, environment: string): string {
  return `https://${slug}-${environment}.example.test`;
}

function setAddress(state: MockState, at: Located, isOpen: boolean): void {
  const project = state.projects.find(({ id }) => id === at.projectId);
  if (!project) return;
  project.environments = project.environments.map((environment) =>
    environment.id === at.environmentId
      ? {
          ...environment,
          url: isOpen ? openAddress(project.slug, environment.name) : null,
        }
      : environment,
  );
}

/**
 * Gives the copies of an environment's services what AntelopeJS Cloud copies
 * of their network settings: the port, the exposure, an open source opening
 * its copy, and the volume, declared empty.
 *
 * @returns Whether a copy is open.
 */
export function copyNetwork(
  network: NetworkState,
  copies: readonly (readonly [source: string, copy: string])[],
): boolean {
  let isOpen = false;
  for (const [source, copy] of copies) {
    const port = network.ports.get(source);
    if (port !== undefined) network.ports.set(copy, port);
    const volume = network.volumes.get(source);
    if (volume !== undefined) network.volumes.set(copy, volume);
    if (network.open.has(source)) {
      network.open.add(copy);
      isOpen = true;
    }
  }
  return isOpen;
}

const portSchema = z.object({ port: z.number().nullable() });

function putPort(state: MockState, body: string, serviceId: string): Reply {
  if (!locate(state, serviceId)) return UNKNOWN_SERVICE;
  const { port } = portSchema.parse(JSON.parse(body));
  const { ports, open } = state.network;
  if (port === null) {
    if (open.has(serviceId)) return NEEDS_PORT;
    ports.delete(serviceId);
    return ACCEPTED;
  }
  if (!Number.isInteger(port) || port < MIN_PORT || port > MAX_PORT) {
    return refused(400, "cloud.errors.settings.invalid_port");
  }
  ports.set(serviceId, port);
  return ACCEPTED;
}

const exposureSchema = z.object({ isPublic: z.boolean() });

function putExposure(state: MockState, body: string, serviceId: string): Reply {
  const at = locate(state, serviceId);
  if (!at) return UNKNOWN_SERVICE;
  const { isPublic } = exposureSchema.parse(JSON.parse(body));
  const { ports, open, exposureRefusal } = state.network;
  if (!isPublic) {
    open.delete(serviceId);
    setAddress(
      state,
      at,
      at.serviceIds.some((id) => open.has(id)),
    );
    return ACCEPTED;
  }
  if (!ports.has(serviceId)) return NEEDS_PORT;
  if (exposureRefusal !== null) return refused(409, exposureRefusal);
  open.add(serviceId);
  setAddress(state, at, true);
  return ACCEPTED;
}

const referenceSchema = z.object({
  key: z.string(),
  serviceId: z.string(),
  publishedKey: z.string(),
});

function postReference(
  state: MockState,
  body: string,
  serviceId: string,
): Reply {
  const at = locate(state, serviceId);
  if (!at) return UNKNOWN_SERVICE;
  const reference = referenceSchema.parse(JSON.parse(body));
  const { variables, published } = state.variables;
  if (reference.serviceId === serviceId) {
    return refused(400, "cloud.errors.settings.self_reference");
  }
  const held = variables.some(
    (variable) =>
      variable.serviceId === serviceId && variable.key === reference.key,
  );
  if (held) return refused(409, "cloud.errors.settings.duplicate_key");
  const database = state.resources.resources
    .get(at.environmentId)
    ?.find((resource) => resource.serviceId === reference.serviceId);
  if (!database && !at.serviceIds.includes(reference.serviceId)) {
    return refused(404, "cloud.errors.settings.unknown_publisher");
  }
  const isPublished = database
    ? database.connectionVariable === reference.publishedKey
    : published.some(
        (value) =>
          value.serviceId === reference.serviceId &&
          value.key === reference.publishedKey,
      );
  if (!isPublished) {
    return refused(404, "cloud.errors.settings.key_not_published");
  }
  variables.push({
    kind: "wired",
    serviceId,
    key: reference.key,
    publisher: reference.serviceId,
    publishedKey: reference.publishedKey,
  });
  return ACCEPTED;
}

const SERVICE = String.raw`^\/api\/cloud\/services\/([^/]+)`;

/** The Cloud API routes that set how a service is reached and what it follows. */
export const SERVICE_ROUTES: SignedInRoute[] = [
  {
    method: "PUT",
    path: new RegExp(String.raw`${SERVICE}\/port$`),
    answer: (state, { body }, [serviceId]) => putPort(state, body, serviceId),
  },
  {
    method: "PUT",
    path: new RegExp(String.raw`${SERVICE}\/network$`),
    answer: (state, { body }, [serviceId]) =>
      putExposure(state, body, serviceId),
  },
  {
    method: "POST",
    path: new RegExp(String.raw`${SERVICE}\/variables\/references$`),
    answer: (state, { body }, [serviceId]) =>
      postReference(state, body, serviceId),
  },
];
