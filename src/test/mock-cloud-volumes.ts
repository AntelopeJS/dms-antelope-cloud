import { z } from "zod";
import type { MockState, Reply } from "./mock-cloud-api";
import type { ServiceRoute } from "./mock-cloud-services";

/** A volume a service of the mock mounts. */
export interface MockVolume {
  readonly name: string;
  readonly mountPath: string;
  readonly sizeGb: number;
}

/** The volume a service of a project's environments mounts, as `volumesOf` answers it. */
export interface MockServiceVolume {
  readonly environment: string;
  readonly service: string;
  /** `null` for none. */
  readonly volume: MockVolume | null;
}

/** The volume sizes the mock's service settings allow, in GiB. */
export const VOLUME_LIMITS = { minGb: 1, maxGb: 10, removedRetentionDays: 7 };

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const ACCEPTED: Reply = { status: 200, text: "" };

export const volumeSchema = z.object({
  name: z.string().max(63).regex(DNS_LABEL),
  mountPath: z.string().regex(/^\/[^\0]*$/),
  sizeGb: z.number().int().min(VOLUME_LIMITS.minGb).max(VOLUME_LIMITS.maxGb),
});

function refused(status: number, code: string): Reply {
  return { status, text: JSON.stringify(code) };
}

function isService(state: MockState, serviceId: string): boolean {
  return state.projects.some(({ environments }) =>
    environments.some(({ services }) =>
      services.some(({ id }) => id === serviceId),
    ),
  );
}

/**
 * Attaches a volume to a service that has none, as AntelopeJS Cloud does: one
 * volume per service, refused past the plan's limits when the mock is told to.
 */
function attachVolume(
  state: MockState,
  body: string,
  serviceId: string,
): Reply {
  if (!isService(state, serviceId)) {
    return refused(404, "cloud.errors.settings.unknown_service");
  }
  const volume = volumeSchema.safeParse(JSON.parse(body));
  if (!volume.success) {
    return refused(400, "cloud.errors.settings.invalid_volume");
  }
  const { volumes, volumeRefusal } = state.network;
  if (volumes.has(serviceId)) {
    return refused(409, "cloud.errors.settings.volume_already_attached");
  }
  if (volumeRefusal !== null) return refused(409, volumeRefusal);
  volumes.set(serviceId, volume.data);
  return ACCEPTED;
}

/** The volumes of a service as its settings answer them. */
export function settingsVolumes(state: MockState, serviceId: string): object[] {
  const volume = state.network.volumes.get(serviceId);
  return volume ? [{ ...volume, usedGb: null }] : [];
}

const refusalSchema = z.object({ code: z.string().min(1).nullable() });

/**
 * `GET /__mock/volumes`: the volume each service mounts, as
 * `{ volumes: [{ serviceId, ...volume }] }`. `POST /__mock/volumes/refuse`:
 * refuses every volume with `{ "code": "<error code>" }` and accepts them
 * again with `{ "code": null }`.
 */
export const VOLUME_CONTROL_ROUTES: [
  string,
  (state: MockState, body: string) => Reply,
][] = [
  [
    "GET /__mock/volumes",
    (state) => ({
      status: 200,
      body: {
        volumes: [...state.network.volumes].map(([serviceId, volume]) => ({
          serviceId,
          ...volume,
        })),
      },
    }),
  ],
  [
    "POST /__mock/volumes/refuse",
    (state, body) => {
      state.network.volumeRefusal = refusalSchema.parse(JSON.parse(body)).code;
      return ACCEPTED;
    },
  ],
];

/** The Cloud API route that attaches a volume to a service. */
export const VOLUME_ROUTES: ServiceRoute[] = [
  {
    method: "POST",
    path: /^\/api\/cloud\/services\/([^/]+)\/volumes$/,
    answer: (state, { body }, [serviceId]) =>
      attachVolume(state, body, serviceId),
  },
];
