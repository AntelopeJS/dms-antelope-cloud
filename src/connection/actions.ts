import { createDevice, type DeviceAuthorization } from "@antelopejs/cloud-sdk";
import { HTTPResult } from "@antelopejs/interface-api";
import { z } from "zod";
import { stopFollowing } from "../deployments/follow";
import { announce } from "./announce";
import { type CloudRead, endpoint, readCloud } from "./cloud";
import { DEVICE_NAME, startDeviceFlow } from "./device-flow";
import { connections } from "./store";

const HTTP_BAD_REQUEST = 400;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;
const HTTP_BAD_GATEWAY = 502;

const projectChoiceSchema = z.object({ projectId: z.string().min(1) });

/** A refusal of an action: its HTTP status and its error code, which names its i18n key. */
export interface Refusal {
  readonly status: number;
  readonly error: string;
}

const MESSAGE_KEY_PREFIX = "$dms_antelope_cloud.errors.";

export const CLOUD_UNREACHABLE: Refusal = {
  status: HTTP_BAD_GATEWAY,
  error: "cloud_unreachable",
};

export const CLOUD_REFUSALS = new Map<CloudRead<unknown>["kind"], Refusal>([
  [
    "revoked",
    {
      status: HTTP_CONFLICT,
      error: "sign_in_revoked",
    },
  ],
  [
    "missing",
    {
      status: HTTP_UNPROCESSABLE,
      error: "unknown_project",
    },
  ],
]);

export const NOT_CONNECTED: Refusal = {
  status: HTTP_CONFLICT,
  error: "not_connected",
};

const ALREADY_CONNECTED: Refusal = {
  status: HTTP_CONFLICT,
  error: "already_connected",
};

export const NO_PROJECT_CHOSEN: Refusal = {
  status: HTTP_BAD_REQUEST,
  error: "project_required",
};

/** The error an action throws to refuse with `refusal`: the dashboard translates its message key. */
export function refuse({ status, error }: Refusal): HTTPResult {
  return new HTTPResult(status, {
    error,
    message: `${MESSAGE_KEY_PREFIX}${error}`,
  });
}

async function authorizeDevice(): Promise<DeviceAuthorization> {
  try {
    return await createDevice(DEVICE_NAME, endpoint());
  } catch {
    throw refuse(CLOUD_UNREACHABLE);
  }
}

/**
 * Starts a device sign-in for the tenant, in place of a pending or failed
 * one. A signed-in tenant is refused unless Antelope Cloud refuses its token,
 * and so is a tenant signed in while the sign-in starts.
 */
export async function connect(
  tenantId: string,
  startedBy: string,
): Promise<void> {
  const stored = await connections().read(tenantId);
  if (stored?.state === "connected") {
    const access = await readCloud(stored, (api) => api.listProjects());
    if (access.kind !== "revoked") throw refuse(ALREADY_CONNECTED);
  }
  const revoked = stored?.state === "connected" ? stored.token : undefined;
  const authorization = await authorizeDevice();
  if (!(await startDeviceFlow(tenantId, startedBy, authorization, revoked))) {
    throw refuse(ALREADY_CONNECTED);
  }
  await announce(tenantId);
}

/** Forgets the tenant's pending or failed sign-in. A signed-in tenant stays. */
export async function cancel(tenantId: string): Promise<void> {
  await connections().removeUnconnected(tenantId);
  await announce(tenantId);
}

/** What the Choose project dialog sends. */
export type ProjectChoice = z.infer<typeof projectChoiceSchema>;

/** Reads the body of the Choose project dialog. */
export function parseProjectChoice(body: unknown): ProjectChoice | undefined {
  return projectChoiceSchema.safeParse(body).data;
}

/**
 * Sets the project this DMS publishes, once Antelope Cloud confirms the
 * workspace has it. When Antelope Cloud refuses the token, the open pages
 * read the connection again and show the sign-in as revoked.
 */
export async function chooseProject(
  tenantId: string,
  choice: ProjectChoice | undefined,
): Promise<void> {
  if (!choice) throw refuse(NO_PROJECT_CHOSEN);
  const model = connections();
  const stored = await model.read(tenantId);
  if (stored?.state !== "connected") throw refuse(NOT_CONNECTED);
  const project = await readCloud(stored, (api) =>
    api.readProject(choice.projectId),
  );
  if (project.kind !== "ok") {
    if (project.kind === "revoked") await announce(tenantId);
    throw refuse(CLOUD_REFUSALS.get(project.kind) ?? CLOUD_UNREACHABLE);
  }
  await model.setProject(tenantId, project.value.id);
  await announce(tenantId);
}

/** Forgets the project of the tenant's connection and keeps its sign-in. */
export async function disconnect(tenantId: string): Promise<void> {
  stopFollowing(tenantId);
  await connections().setProject(tenantId, null);
  await announce(tenantId);
}

/** Deletes whatever the module stores for the tenant, its token included. */
export async function signOut(tenantId: string): Promise<void> {
  stopFollowing(tenantId);
  await connections().delete(tenantId);
  await announce(tenantId);
}
