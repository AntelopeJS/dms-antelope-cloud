import { RegisterSchema } from "@antelopejs/interface-database-decorators";
import { AddFrontendModule } from "@antelopejs/interface-dms/page";
import { cloudSettings } from "./config";
import { resumeDeviceFlows, stopDeviceFlows } from "./connection/device-flow";
import { SCHEMA_NAME } from "./connection/store";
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

export async function startModule(): Promise<void> {
  await RegisterSchema(SCHEMA_NAME);
  if (!cloudSettings().managed) await resumeDeviceFlows();
  await AddFrontendModule(frontendRegistration());
}

export function stopModule(): void {
  stopDeviceFlows();
  stopFollowing();
  stopFollowingPromotions();
}
