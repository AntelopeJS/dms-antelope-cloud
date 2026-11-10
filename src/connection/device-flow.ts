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

interface Flow {
  readonly tenantId: string;
  readonly device: Sealed;
}

/**
 * What a trade of the device code gave. `spent` is a code the cloud no longer
 * trades, as when another poller traded it first: that poller records the
 * result, and a sign-in nobody records reads as expired once its code is.
 */
type Exchange =
  | { kind: "approved"; token: DeviceToken }
  | { kind: "pending" }
  | { kind: "slow-down" }
  | { kind: "spent" }
  | { kind: "refused"; reason: FailureReason };

const PENDING: Exchange = { kind: "pending" };
const EXPIRED: Exchange = { kind: "refused", reason: "expired" };

const EXCHANGE_REFUSALS = new Map<string, Exchange>([
  ["authorization_pending", PENDING],
  ["slow_down", { kind: "slow-down" }],
  ["access_denied", { kind: "refused", reason: "denied" }],
  ["expired_token", EXPIRED],
  ["invalid_grant", { kind: "spent" }],
]);

const followedFlows = new Map<string, NodeJS.Timeout | "polling">();
let activeRun: symbol | undefined;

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
  result: Extract<Exchange, { kind: "approved" | "refused" }>,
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
 * next one, or `undefined` once the flow is over, settled here, by a request
 * that cancelled or replaced it, or by the poller that traded its code.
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
  if (result.kind === "spent") return undefined;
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
  followedFlows.set(
    flow.device.data,
    setTimeout(() => void step(flow, owner), delayS * MS_PER_S),
  );
}

async function step(flow: Flow, owner: symbol): Promise<void> {
  followedFlows.set(flow.device.data, "polling");
  const delayS = await poll(flow).catch(() => RETRY_S);
  if (owner !== activeRun) return;
  if (delayS === undefined) {
    followedFlows.delete(flow.device.data);
    return;
  }
  schedule(flow, delayS, owner);
}

/** Polls a flow after `delayS`, unless this process polls it already. */
function follow(flow: Flow, delayS: number): void {
  if (!activeRun || followedFlows.has(flow.device.data)) return;
  schedule(flow, delayS, activeRun);
}

/**
 * Stores the tenant's device sign-in in place of a pending or failed one, or
 * of the sign-in whose token is `revokedToken`, and polls it until it is
 * approved, refused or expired.
 *
 * @returns Whether it started: `false` when the tenant is signed in.
 */
export async function startDeviceFlow(
  tenantId: string,
  startedBy: string,
  authorization: DeviceAuthorization,
  revokedToken: Sealed | undefined,
): Promise<boolean> {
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
  if (!(await connections().startFlow(pending, revokedToken))) return false;
  follow({ tenantId, device: pending.device }, pending.intervalS);
  return true;
}

/** Polls every stored sign-in still pending, as after a restart. */
export async function resumeDeviceFlows(): Promise<void> {
  activeRun = Symbol("device flows");
  for (const pending of await connections().pending()) {
    follow(
      { tenantId: pending._id, device: pending.device },
      pending.intervalS,
    );
  }
}

/** Stops polling. A stored sign-in stays pending for the next start. */
export function stopDeviceFlows(): void {
  activeRun = undefined;
  for (const timer of followedFlows.values()) {
    if (timer !== "polling") clearTimeout(timer);
  }
  followedFlows.clear();
}
