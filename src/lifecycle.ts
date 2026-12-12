import { RegisterSchema } from "@antelopejs/interface-database-decorators";
import {
  Hook,
  RegisterHook,
  UnregisterHook,
  type UserDeletedHookPayload,
} from "@antelopejs/interface-dms/hooks";
import { AddFrontendModule } from "@antelopejs/interface-dms/page";
import { cloudSettings } from "./config";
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

/** Erases the deleted user from the sign-ins the module keeps. */
async function forgetDeletedUser(
  payload: UserDeletedHookPayload,
): Promise<void> {
  await connections().forgetUser(payload.userId, payload.tenantIds);
}

export async function startModule(): Promise<void> {
  await RegisterSchema(SCHEMA_NAME);
  RegisterHook(Hook.USER_DELETED, forgetDeletedUser);
  if (!cloudSettings().managed) await resumeDeviceFlows();
  await AddFrontendModule(frontendRegistration());
}

export function stopModule(): void {
  UnregisterHook(Hook.USER_DELETED, forgetDeletedUser);
  stopDeviceFlows();
  stopFollowing();
  stopFollowingPromotions();
}
