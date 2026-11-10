import { AddFrontendModule } from "@antelopejs/interface-dms/page";
import { type AntelopeCloudConfig, configureCloudModule } from "./config";
import { frontendModule } from "./frontend-module";

export type { AntelopeCloudConfig } from "./config";

export async function construct(
  config: AntelopeCloudConfig = {},
): Promise<void> {
  configureCloudModule(config);
  await import("./pages/navigation");
  await import("./pages/connection");
}

export async function start(): Promise<void> {
  await AddFrontendModule(frontendModule());
}
