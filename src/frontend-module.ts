import { resolve } from "node:path";
import type { FrontendModuleRegistration } from "@antelopejs/interface-dms/page";
import type { AntelopeCloudConfig } from "./config";
import { isCloudModuleConfigured } from "./configured";

/** The module's Vue frontend registration, as the running module adds it. */
export function frontendRegistration(): FrontendModuleRegistration {
  return {
    name: "@antelopejs/dms-antelope-cloud-frontend-vue",
    sourcePath: resolve(__dirname, "../frontend-vue"),
    renderer: { name: "vue", version: "3" },
  };
}

/**
 * The `config` to registration function `dmsFrontend` in package.json names.
 * `ajs dms dev`, `build` and `start` load this file on its own, so it imports
 * nothing at runtime beyond Node built-ins and `configured.ts`, which imports
 * nothing. A project that gave the module no `secretKey` does not run it, so
 * its dashboard gets no frontend either.
 */
export function frontendModule(
  config?: AntelopeCloudConfig | null,
): FrontendModuleRegistration | undefined {
  return isCloudModuleConfigured(config) ? frontendRegistration() : undefined;
}
