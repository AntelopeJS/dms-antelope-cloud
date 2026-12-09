import { antelopeKnipConfig } from "@antelopejs/tooling-configs/knip";

/**
 * `dotenv` is loaded only by `playground/antelope.config.ts`, which the preset
 * ignores.
 */
export default antelopeKnipConfig({ ignoreDependencies: ["dotenv"] });
