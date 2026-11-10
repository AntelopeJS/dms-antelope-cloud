import { createDevice, type DeviceAuthorization } from "@antelopejs/cloud-sdk";
import { HTTPResult } from "@antelopejs/interface-api";
import { z } from "zod";
import { announce } from "./announce";
import { type CloudRead, endpoint, readCloud } from "./cloud";
import { DEVICE_NAME, startDeviceFlow } from "./device-flow";
import type { Sealed } from "./seal";
import { connections, type StoredConnection } from "./store";

const HTTP_BAD_REQUEST = 400;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;
const HTTP_BAD_GATEWAY = 502;

const projectChoiceSchema = z.object({ projectId: z.string().min(1) });

interface Refusal {
  readonly status: number;
  readonly error: string;
  readonly message: string;
}

const CLOUD_UNREACHABLE: Refusal = {
  status: HTTP_BAD_GATEWAY,
  error: "cloud_unreachable",
  message: "Antelope Cloud did not answer.",
};

const CLOUD_REFUSALS = new Map<CloudRead<unknown>["kind"], Refusal>([
  [
    "revoked",
    {
      status: HTTP_CONFLICT,
      error: "sign_in_revoked",
      message: "Antelope Cloud refused the stored sign-in: sign in again.",
    },
  ],
  [
    "missing",
    {
      status: HTTP_UNPROCESSABLE,
      error: "unknown_project",
      message: "Antelope Cloud has no such project in this workspace.",
    },
  ],
]);

const NOT_CONNECTED: Refusal = {
  status: HTTP_CONFLICT,
  error: "not_connected",
  message: "This workspace is not signed in to Antelope Cloud.",
};

const ALREADY_CONNECTED: Refusal = {
  status: HTTP_CONFLICT,
  error: "already_connected",
  message: "This workspace is already signed in to Antelope Cloud.",
};

const NO_PROJECT_CHOSEN: Refusal = {
  status: HTTP_BAD_REQUEST,
  error: "bad_request",
  message: "Choose a project.",
};

function refuse({ status, error, message }: Refusal): HTTPResult {
  return new HTTPResult(status, { error, message });
}

async function authorizeDevice(): Promise<DeviceAuthorization> {
  try {
    return await createDevice(DEVICE_NAME, endpoint());
  } catch {
    throw refuse(CLOUD_UNREACHABLE);
  }
}

/**
 * The token of the tenant's sign-in, once Antelope Cloud refused it, that a
 * new sign-in may replace. `undefined` when the tenant is not signed in.
 *
 * @throws `already_connected` while Antelope Cloud still takes the token.
 */
async function revokedToken(
  stored: StoredConnection | undefined,
): Promise<Sealed | undefined> {
  if (stored?.state !== "connected") return undefined;
  const access = await readCloud(stored, (api) => api.listProjects());
  if (access.kind !== "revoked") throw refuse(ALREADY_CONNECTED);
  return stored.token;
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
  const revoked = await revokedToken(await connections().read(tenantId));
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
 * workspace has it.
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
    throw refuse(CLOUD_REFUSALS.get(project.kind) ?? CLOUD_UNREACHABLE);
  }
  await model.setProject(tenantId, project.value.id);
  await announce(tenantId);
}

/** Forgets the project of the tenant's connection and keeps its sign-in. */
export async function disconnect(tenantId: string): Promise<void> {
  await connections().setProject(tenantId, null);
  await announce(tenantId);
}

/** Deletes whatever the module stores for the tenant, its token included. */
export async function signOut(tenantId: string): Promise<void> {
  await connections().delete(tenantId);
  await announce(tenantId);
}
