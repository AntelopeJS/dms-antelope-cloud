/**
 * The e2e suite's journeys config, read by the `@antelopejs/dms/e2e` kit: the
 * playground a run serves, the commands that prepare it, and the feature
 * whose journeys run first. The journeys live in `journeys/` beside it.
 */
interface JourneysConfig {
  playground: string;
  prepare: string[][];
  smoke: string;
}

const config: JourneysConfig = {
  playground: "playground",
  prepare: [
    ["mkdir", "-p", "playground/node_modules"],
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
};

export default config;
