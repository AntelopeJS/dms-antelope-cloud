import { antelopeKnipConfig } from "@antelopejs/tooling-configs/knip";

/**
 * `dotenv` is loaded only by `playground/antelope.config.ts`, which the preset
 * ignores. `@types/semver` types the declarations of
 * `mongodb-memory-server-core`, which no source imports by name.
 * `#dms/frontend-module` is a virtual module the DMS frontend build provides.
 */
export default Object.assign(
  antelopeKnipConfig({ ignoreDependencies: ["dotenv", "@types/semver"] }),
  { ignoreUnresolved: ["#dms/frontend-module"] },
);
