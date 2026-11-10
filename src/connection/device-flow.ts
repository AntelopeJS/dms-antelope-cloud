import {
  CloudApiError,
  type DeviceAuthorization,
  type DeviceToken,
  exchangeDevice,
} from "@antelopejs/cloud-sdk";
import { cloudSettings } from "../config";
import { announce } from "./announce";
import { endpoint } from "./cloud";
import { open, type Sealed, seal } from "./seal";
import {
  connections,
  type FailureReason,
  type PendingConnection,
  type StoredConnection,
} from "./store";

/** How Antelope Cloud names this server among the devices a person approved. */
export const DEVICE_NAME = "AntelopeJS DMS";
const SLOW_DOWN_S = 5;
const RETRY_S = 5;
const MS_PER_S = 1_000;

/** A device sign-in to poll: its tenant and its sealed device code. */
interface Flow {
  readonly tenantId: string;
  readonly device: Sealed;
}

/** What one trade of the device code for a token gave. */
type Exchange =
  | { kind: "approved"; token: DeviceToken }
  | { kind: "pending" }
  | { kind: "slow-down" }
  | { kind: "refused"; reason: FailureReason };

const PENDING: Exchange = { kind: "pending" };
const EXPIRED: Exchange = { kind: "refused", reason: "expired" };

const EXCHANGE_REFUSALS = new Map<string, Exchange>([
  ["authorization_pending", PENDING],
  ["slow_down", { kind: "slow-down" }],
  ["access_denied", { kind: "refused", reason: "denied" }],
  ["expired_token", EXPIRED],
  ["invalid_grant", EXPIRED],
]);

/** The flows this process polls, by device ciphertext: a timer, or `null` while a poll runs. */
const timers = new Map<string, NodeJS.Timeout | null>();

/** Identifies the current start of the module; `undefined` while it is stopped. */
let run: symbol | undefined;

async function exchange(deviceCode: string): Promise<Exchange> {
  try {
    return {
      kind: "approved",
      token: await exchangeDevice(deviceCode, endpoint()),
    };
  } catch (error) {
    if (!(error instanceof CloudApiError)) return PENDING;
    return EXCHANGE_REFUSALS.get(error.code) ?? PENDING;
  }
}

function settled(
  stored: PendingConnection,
  result: Exclude<Exchange, { kind: "pending" | "slow-down" }>,
  now: Date,
): StoredConnection {
  if (result.kind === "refused") {
    return { _id: stored._id, state: "failed", reason: result.reason, at: now };
  }
  return {
    _id: stored._id,
    state: "connected",
    token: seal(
      cloudSettings().sealingKey,
      stored._id,
      result.token.access_token,
    ),
    workspaceId: result.token.workspace_id,
    workspaceName: result.token.workspace_name ?? null,
    projectId: null,
    connectedBy: stored.startedBy,
    connectedAt: now,
  };
}

/**
 * One poll of a flow, from what is stored: the seconds to wait before the
 * next one, or `undefined` once the flow is over, settled here or by a
 * request that cancelled or replaced it.
 */
async function poll(flow: Flow): Promise<number | undefined> {
  const model = connections();
  const stored = await model.read(flow.tenantId);
  if (stored?.state !== "pending" || stored.device.data !== flow.device.data) {
    return undefined;
  }
  const result =
    stored.expiresAt <= new Date()
      ? EXPIRED
      : await exchange(
          open(cloudSettings().sealingKey, flow.tenantId, stored.device),
        );
  if (result.kind === "pending") return stored.intervalS;
  if (result.kind === "slow-down") {
    const intervalS = stored.intervalS + SLOW_DOWN_S;
    await model.slowFlow(flow.tenantId, flow.device, intervalS);
    return intervalS;
  }
  await model.settleFlow(flow.device, settled(stored, result, new Date()));
  await announce(flow.tenantId);
  return undefined;
}

function schedule(flow: Flow, delayS: number, owner: symbol): void {
  timers.set(
    flow.device.data,
    setTimeout(() => void step(flow, owner), delayS * MS_PER_S),
  );
}

async function step(flow: Flow, owner: symbol): Promise<void> {
  timers.set(flow.device.data, null);
  const delayS = await poll(flow).catch(() => RETRY_S);
  if (owner !== run) return;
  if (delayS === undefined) {
    timers.delete(flow.device.data);
    return;
  }
  schedule(flow, delayS, owner);
}

/** Polls a flow after `delayS`, unless this process polls it already. */
function follow(flow: Flow, delayS: number): void {
  if (!run || timers.has(flow.device.data)) return;
  schedule(flow, delayS, run);
}

/**
 * Stores the tenant's device sign-in in place of what the tenant had, and
 * polls it until it is approved, refused or expired.
 */
export async function startDeviceFlow(
  tenantId: string,
  startedBy: string,
  authorization: DeviceAuthorization,
): Promise<void> {
  const now = new Date();
  const pending: PendingConnection = {
    _id: tenantId,
    state: "pending",
    device: seal(
      cloudSettings().sealingKey,
      tenantId,
      authorization.device_code,
    ),
    userCode: authorization.user_code,
    verificationUri: authorization.verification_uri,
    verificationUriComplete: authorization.verification_uri_complete,
    expiresAt: new Date(now.getTime() + authorization.expires_in * MS_PER_S),
    intervalS: authorization.interval,
    startedBy,
    startedAt: now,
  };
  await connections().put(pending);
  follow({ tenantId, device: pending.device }, pending.intervalS);
}

/** Polls every stored sign-in still pending, as after a restart. */
export async function resumeDeviceFlows(): Promise<void> {
  run = Symbol("device flows");
  for (const pending of await connections().pending()) {
    follow(
      { tenantId: pending._id, device: pending.device },
      pending.intervalS,
    );
  }
}

/** Stops polling. A stored sign-in stays pending for the next start. */
export function stopDeviceFlows(): void {
  run = undefined;
  for (const timer of timers.values()) {
    if (timer) clearTimeout(timer);
  }
  timers.clear();
}
