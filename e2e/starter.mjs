import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * @typedef {import("./support.mjs").Ctx} Ctx
 */

/**
 * The `envOverrides` and the module of this module, as a project that a Cloud
 * development environment runs configures them: the four variables feed its
 * config alone.
 */
const OWN_OVERRIDES = `    ANTELOPE_CLOUD_API_URL: "modules.antelope-cloud.config.apiUrl",
    ANTELOPE_CLOUD_PROJECT_ID: "modules.antelope-cloud.config.managed.projectId",
    ANTELOPE_CLOUD_SECRET_KEY: "modules.antelope-cloud.config.secretKey",
    ANTELOPE_CLOUD_TOKEN: "modules.antelope-cloud.config.managed.token",
`;

const OWN_MODULE = `    "antelope-cloud": {
      source: { type: "package", package: "@antelopejs/dms-antelope-cloud", version: ">=0.1.0 <0.2.0" },
      config: {},
    },
`;

/**
 * The `antelope.config.ts` of the DMS starter, AntelopeJS/template-dms at
 * main: its modules, as packages, and the `envOverrides` its production
 * reads, with this module and its variables when `managed`. The module reads
 * it as the project's config, so its plan, its apply and its Variables are
 * the starter's.
 *
 * @param {boolean} managed Whether the project also configures this module from variables
 * @returns {string} The file's text
 */
function starterConfig(managed) {
  return `import { defineConfig } from "@antelopejs/interface-core/config";

export default defineConfig({
  name: "template-dms",
  envOverrides: {
${managed ? OWN_OVERRIDES : ""}    MONGODB_URL: "modules.mongodb.config.url",
    JWT_SECRET: "modules.dms.config.auth.jwtSecret",
    AUTH_JWT_SECRET: "modules.auth-jwt.config.secret",
    DMS_BOOTSTRAP_SECRET: "modules.dms.config.frontend.bootstrapSecret",
    DMS_CLIENT_BASE_URL: "modules.dms.config.clientBaseUrl",
    API_PUBLIC_BASE_URL: "modules.api.config.publicBaseUrl",
    DMS_HTML_RENDER_SECRET: "modules.dms.config.htmlRender.serviceSecret",
    FILE_STORAGE_PATH: "modules.file-storage-local.config.storagePath",
  },
  modules: {
${managed ? OWN_MODULE : ""}    dms: {
      source: { type: "package", package: "@antelopejs/dms", version: ">=0.25.0 <0.26.0" },
      config: { auth: { jwtSecret: "dev" }, frontend: { bootstrapSecret: "" } },
    },
    mongodb: {
      source: { type: "package", package: "@antelopejs/mongodb", version: "~1.8.15" },
      config: { url: "mongodb://localhost:27017", database: "dms" },
    },
    "auth-jwt": {
      source: { type: "package", package: "@antelopejs/auth-jwt", version: "~1.1.3" },
      config: { secret: "dev" },
    },
    api: {
      source: { type: "package", package: "@antelopejs/api", version: "~1.7.10" },
      config: { servers: [{ protocol: "http", port: 5010 }] },
    },
    "file-storage-local": {
      source: { type: "package", package: "@antelopejs/file-storage-local", version: ">=0.2.3 <0.3.0" },
      config: { storagePath: ".antelope/file-storage", defaultVisibility: "private" },
    },
  },
});
`;
}

/**
 * The variables each service of a starter's environment must hold for its
 * production to start: the app every `envOverrides` key and the setup
 * token, the dashboard each variable it reads.
 */
export const STARTER_NEEDS = {
  app: [
    "API_PUBLIC_BASE_URL",
    "AUTH_JWT_SECRET",
    "DMS_BOOTSTRAP_SECRET",
    "DMS_CLIENT_BASE_URL",
    "DMS_HTML_RENDER_SECRET",
    "DMS_SETUP_TOKEN",
    "FILE_STORAGE_PATH",
    "JWT_SECRET",
    "MONGODB_URL",
  ],
  dashboard: [
    "DMS_API_BASE_URL",
    "DMS_BOOTSTRAP_SECRET",
    "DMS_CLIENT_BASE_URL",
    "DMS_CLIENT_IP_HEADER",
    "DMS_HTML_RENDER_SECRET",
    "DMS_SESSION_SECRET",
  ],
};

/** The dashboard Dockerfile of the starter, as its repository holds it. */
export const STARTER_DASHBOARD_DOCKERFILE = `FROM node:24-slim
WORKDIR /app
USER node
EXPOSE 3001
CMD ["/app/node_modules/.bin/ajs-dms", "start"]
`;

/**
 * Runs `body` while the run's playground reads as the DMS starter, then puts
 * the playground's own config back, whether `body` passed or not. The
 * backend loads no module from the file: only the module's reads of the
 * project's config see it.
 *
 * @param {Ctx} ctx The journey
 * @param {() => Promise<void>} body What the journey does on the starter
 * @param {{ managed?: boolean }} [options] `managed`: the starter of a project a Cloud development environment runs
 * @returns {Promise<void>}
 */
export async function asStarter(ctx, body, { managed = false } = {}) {
  const file = join(ctx.state.runPlayground ?? "", "antelope.config.ts");
  const own = await readFile(file, "utf8");
  try {
    await writeFile(file, starterConfig(managed));
    await body();
  } finally {
    await writeFile(file, own);
  }
}
