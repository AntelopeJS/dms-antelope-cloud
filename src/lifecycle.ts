import { RegisterSchema } from "@antelopejs/interface-database-decorators";
import {
  Hook,
  type MemberChangeHookPayload,
  RegisterHook,
  UnregisterHook,
  type UserDeletedHookPayload,
} from "@antelopejs/interface-dms/hooks";
import { AddFrontendModule } from "@antelopejs/interface-dms/page";
import { cloudSettings } from "./config";
import { endSignInsOf, forgetTenant } from "./connection/actions";
import { resumeDeviceFlows, stopDeviceFlows } from "./connection/device-flow";
import { connections, SCHEMA_NAME } from "./connection/store";
import { stopFollowing } from "./deployments/follow";
import { stopFollowingPromotions } from "./environments/follower";
import { frontendRegistration } from "./frontend-module";

/**
 * The lifecycle of the configured module. `index.ts` loads this file only
 * once the project gave the module its `secretKey`: importing it declares the
 * module's table, and its pages declare their routes.
 */
export async function registerPages(): Promise<void> {
  await import("./pages/navigation");
  await import("./pages/connection");
  await import("./pages/changes");
  await import("./pages/versions");
  await import("./pages/version");
  await import("./pages/resources");
  await import("./pages/variables");
  await import("./pages/deployments");
  await import("./pages/deployment");
  await import("./pages/logs");
  await import("./pages/environments");
  await import("./pages/overview");
  await import("./pages/setup");
}

/** Ends the pending sign-ins of a member who leaves a workspace or stops owning it. */
async function endLeavingOwnerSignIns(
  change: MemberChangeHookPayload,
): Promise<void> {
  if (
    change.kind === "removed" ||
    (change.kind === "ownership" && !change.isTenantOwner)
  ) {
    await endSignInsOf(change.userId);
  }
}

/** Ends the deleted user's pending sign-ins and erases them from the finished ones. */
async function forgetDeletedUser(
  payload: UserDeletedHookPayload,
): Promise<void> {
  await endSignInsOf(payload.userId, payload.tenantIds);
  await connections().forgetUser(payload.userId, payload.tenantIds);
}

export async function startModule(): Promise<void> {
  await RegisterSchema(SCHEMA_NAME);
  RegisterHook(Hook.TENANT_DELETED, forgetTenant);
  RegisterHook(Hook.MEMBER_BEING_CHANGED, endLeavingOwnerSignIns);
  RegisterHook(Hook.USER_DELETED, forgetDeletedUser);
  if (!cloudSettings().managed) await resumeDeviceFlows();
  await AddFrontendModule(frontendRegistration());
}

export function stopModule(): void {
  UnregisterHook(Hook.TENANT_DELETED, forgetTenant);
  UnregisterHook(Hook.MEMBER_BEING_CHANGED, endLeavingOwnerSignIns);
  UnregisterHook(Hook.USER_DELETED, forgetDeletedUser);
  stopDeviceFlows();
  stopFollowing();
  stopFollowingPromotions();
}
