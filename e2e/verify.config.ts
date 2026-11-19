/**
 * The e2e suite's config, read by the `@antelopejs/dms/e2e` kit from the
 * folder `e2eConfig({ skill })` names: the playground a run serves, the
 * commands that prepare it, and where the journeys live. The kit's decoder
 * also requires `userFacing`, `smokeJourney`, `doors` and `formal`, which the
 * suite leaves empty or descriptive.
 */
interface SuiteConfig {
  playground: string;
  prepare: string[][];
  smoke: string;
  smokeJourney: string;
  /** The folder of the journeys modules, relative to the repository root. */
  journeys: string;
  userFacing: never[];
  doors: Record<string, never>;
  formal: never[];
}

const config: SuiteConfig = {
  playground: "playground",
  prepare: [
    [
      "pnpm",
      "install",
      "--frozen-lockfile",
      "--prefer-offline",
      "--ignore-scripts",
    ],
    ["pnpm", "run", "build"],
  ],
  smoke: "smoke",
  smokeJourney:
    "onboard, sign in, read the module's sidebar, see the mock API online on Connection, then unreachable once it fails",
  journeys: "e2e/journeys",
  userFacing: [],
  doors: {},
  formal: [],
};

export default config;
