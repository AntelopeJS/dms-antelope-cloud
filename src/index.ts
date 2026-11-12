import { Logging } from "@antelopejs/interface-core/logging";
import { type AntelopeCloudConfig, configureCloudModule } from "./config";
import { NOT_CONFIGURED_NOTICE } from "./configured";

export type { AntelopeCloudConfig } from "./config";

const LOG_CHANNEL = "antelope-cloud";

let lifecycle: typeof import("./lifecycle") | undefined;

export async function construct(
  config: AntelopeCloudConfig = {},
): Promise<void> {
  if (!configureCloudModule(config)) {
    lifecycle = undefined;
    new Logging.Channel(LOG_CHANNEL).Info(NOT_CONFIGURED_NOTICE);
    return;
  }
  lifecycle = await import("./lifecycle");
  await lifecycle.registerPages();
}

export async function start(): Promise<void> {
  await lifecycle?.startModule();
}

export function stop(): void {
  lifecycle?.stopModule();
}
