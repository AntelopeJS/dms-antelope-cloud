import { resolve } from "node:path";
import { defineConfig } from "@antelopejs/interface-core/config";
import { config as loadDotenv } from "dotenv";

loadDotenv({ path: resolve(__dirname, ".env"), quiet: true });

const CLIENT_URL = process.env.DMS_CLIENT_BASE_URL ?? "http://localhost:3001";
const DEV_ONLY_SECRET_KEY = "playground-only-secret-key-never-deploy-it";
const PREBUILT = Boolean(process.env.DMS_PREBUILT);

export default defineConfig({
  name: "dms-antelope-cloud-playground",
  modules: {
    "antelope-cloud": {
      source: {
        type: "local",
        path: "..",
        watchDir: ["src"],
        installCommand: PREBUILT ? [] : ["pnpm build"],
        reloadCommand: ["antelopejs-tsc"],
      },
      config: {
        apiUrl: process.env.ANTELOPE_CLOUD_API_URL || undefined,
        secretKey: process.env.ANTELOPE_CLOUD_SECRET_KEY || DEV_ONLY_SECRET_KEY,
        repositoryPath:
          process.env.ANTELOPE_CLOUD_REPOSITORY ||
          resolve(__dirname, ".antelope/sandbox-repo"),
        managed: {
          token: process.env.ANTELOPE_CLOUD_TOKEN,
          projectId: process.env.ANTELOPE_CLOUD_PROJECT_ID,
        },
      },
    },
    /**
     * The copy pnpm installed for the module (`@antelopejs/dms` in devDependencies), loaded in
     * place. `ajs dms dev` looks for a package module in the project's node_modules or under
     * its unversioned cache folder, and core 1.23 names a cache folder with the version, so a
     * package source would leave the DMS pages out of the dashboard (AntelopeJS/dms-frontend#357).
     * The backend test host still installs dms as a package.
     */
    dms: {
      source: {
        type: "local",
        path: "../node_modules/@antelopejs/dms",
      },
      config: {
        apiBaseUrl: "${@api.API_PUBLIC_BASE_URL}",
        clientBaseUrl: CLIENT_URL,
        frontend: { bootstrapSecret: process.env.DMS_BOOTSTRAP_SECRET },
        htmlRender: { serviceSecret: process.env.DMS_HTML_RENDER_SECRET },
        docsPreview: true,
        homepage: "/modules/antelope-cloud/overview",
        meta: {
          title: "AntelopeJS Cloud playground",
          description: "Develop the AntelopeJS Cloud DMS module",
        },
        auth: {
          jwtSecret: process.env.DMS_JWT_SECRET ?? "dev",
          signInCountry: { database: false },
        },
      },
    },
    mongodb: {
      source: {
        type: "package",
        package: "@antelopejs/mongodb",
        version: "~1.10.0",
      },
      config: {
        url:
          process.env.MONGO_URL ??
          process.env.MONGODB_URL ??
          "mongodb://127.0.0.1:27017",
        database:
          process.env.MONGO_DATABASE ??
          process.env.MONGODB_DATABASE ??
          "dms_antelope_cloud_playground",
      },
    },
    "event-store-database": {
      source: {
        type: "package",
        package: "@antelopejs/event-store-database",
        version: "~0.1.0",
      },
    },
    "auth-jwt": {
      source: {
        type: "package",
        package: "@antelopejs/auth-jwt",
        version: "^1.3.0",
      },
      config: { secret: process.env.AUTH_JWT_SECRET ?? "dev" },
    },
    api: {
      source: {
        type: "package",
        package: "@antelopejs/api",
        version: "~1.9.0",
      },
      config: {
        servers: [{ protocol: "http", port: Number(process.env.PORT ?? 5010) }],
        publicBaseUrl: process.env.DMS_CLIENT_BASE_URL,
        cors: { allowedOrigins: [CLIENT_URL, "http://127.0.0.1:3001"] },
      },
    },
    "file-storage-local": {
      source: {
        type: "package",
        package: "@antelopejs/file-storage-local",
        version: "^0.3.0",
      },
      config: {
        storagePath: resolve(__dirname, ".antelope/file-storage"),
        baseUrl: "${@api.API_PUBLIC_BASE_URL}",
        defaultVisibility: "private",
      },
    },
    nodemailer: {
      source: {
        type: "package",
        package: "@antelopejs/nodemailer",
        version: "^0.0.17",
      },
      config: {
        host: process.env.SMTP_HOST ?? "127.0.0.1",
        port: Number(
          process.env.DMS_SMTP_PORT ?? process.env.SMTP_PORT ?? 1025,
        ),
        secure: false,
        defaults: { from: "DMS playground <dev@example.test>" },
      },
    },
  },
});
