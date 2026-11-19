/** A kind of one-way door. */
type DoorKind =
  | "data"
  | "format"
  | "contract"
  | "outbound"
  | "exposure"
  | "publish";

/** Path rules for one door kind: globs and declared funnel modules. */
interface DoorRule {
  globs: string[];
  funnels: string[];
  why: string;
}

/** The repository's layer of the verification skill, read by `dms-control` and the e2e kit. */
interface VerifyConfig {
  playground: string;
  prepare: string[][];
  userFacing: string[];
  notUserFacing: string[];
  shared: string[];
  smoke: string;
  smokeJourney: string;
  /** The folder of the journeys modules, relative to the repository root. */
  journeys: string;
  doors: Record<DoorKind, DoorRule | null>;
  formal: never[];
}

const config: VerifyConfig = {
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
  userFacing: [
    "src/**",
    "frontend-vue/app/**",
    "frontend-vue/i18n/**",
    "frontend-vue/dms.frontend.ts",
    "playground/**",
  ],
  notUserFacing: ["src/test/**"],
  shared: [
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "tsconfig.json",
    "antelope-lock/**",
    "playground/antelope.config.ts",
    "src/test/mock-cloud*.ts",
    "e2e/*.mjs",
    "e2e/*.ts",
    ".agents/skills/verify-dms-antelope-cloud/verify.config.ts",
  ],
  smoke: "smoke",
  smokeJourney:
    "onboard, sign in, read the module's sidebar, see the mock API online on Connection, then unreachable once it fails",
  journeys: "e2e/journeys",
  doors: {
    data: {
      globs: ["src/git/**", "src/connection/store.ts"],
      funnels: [],
      why: "publishing commits, tags and pushes to the owner's repository and its origin, and the module's table holds the stored AntelopeJS Cloud sign-in: neither comes back when the code is reverted",
    },
    format: {
      globs: ["src/connection/store.ts", "src/connection/seal.ts"],
      funnels: [],
      why: "the next version of the module reads the connection row and decrypts the token this version sealed",
    },
    contract: {
      globs: [
        "package.json",
        "src/config.ts",
        "src/pages/slugs.ts",
        "frontend-vue/package.json",
      ],
      funnels: [],
      why: "projects set the module's options, link to its page paths, and load its frontend within the renderer range",
    },
    outbound: {
      globs: [
        "src/connection/cloud.ts",
        "src/git/publisher.ts",
        "src/git/promotion.ts",
      ],
      funnels: [],
      why: "the module sends the stored token to AntelopeJS Cloud and pushes the owner's code to origin",
    },
    exposure: {
      globs: ["src/pages/navigation.ts", "src/pages/project-guard.ts"],
      funnels: [],
      why: "these register the pages and decide what each one answers before a project is chosen",
    },
    publish: {
      globs: ["package.json", ".release-it.json", ".github/workflows/release.yml"],
      funnels: [],
      why: "the package name, its files and the release workflow claim @antelopejs/dms-antelope-cloud in the npm registry",
    },
  },
  formal: [],
};

export default config;
