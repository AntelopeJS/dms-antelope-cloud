import { RegisterSchema } from "@antelopejs/interface-database-decorators";
import { AddFrontendModule } from "@antelopejs/interface-dms/page";
import { type AntelopeCloudConfig, configureCloudModule } from "./config";
import { resumeDeviceFlows, stopDeviceFlows } from "./connection/device-flow";
import { SCHEMA_NAME } from "./connection/store";
import { stopFollowing } from "./deployments/follow";
import { stopFollowingPromotions } from "./environments/follower";
import { frontendModule } from "./frontend-module";

export type { AntelopeCloudConfig } from "./config";

export async function construct(
  config: AntelopeCloudConfig = {},
): Promise<void> {
  configureCloudModule(config);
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

export async function start(): Promise<void> {
  await RegisterSchema(SCHEMA_NAME);
  await resumeDeviceFlows();
  await AddFrontendModule(frontendModule());
}

export function stop(): void {
  stopDeviceFlows();
  stopFollowing();
  stopFollowingPromotions();
}
