import { resolve } from "node:path";
import { defineConfig } from "@antelopejs/interface-core/config";
import { config as loadDotenv } from "dotenv";

loadDotenv({ path: resolve(__dirname, ".env"), quiet: true });

const CLIENT_URL = process.env.DMS_CLIENT_BASE_URL ?? "http://localhost:3001";
const DEV_ONLY_SECRET_KEY = "playground-only-secret-key-never-deploy-it";

export default defineConfig({
  name: "dms-antelope-cloud-playground",
  modules: {
    "antelope-cloud": {
      source: {
        type: "local",
        path: "..",
        watchDir: ["src"],
        installCommand: ["pnpm build"],
        reloadCommand: ["pnpm exec tsc"],
      },
      config: {
        apiUrl: process.env.ANTELOPE_CLOUD_API_URL || undefined,
        secretKey: process.env.ANTELOPE_CLOUD_SECRET_KEY || DEV_ONLY_SECRET_KEY,
        repositoryPath:
          process.env.ANTELOPE_CLOUD_REPOSITORY ||
          resolve(__dirname, ".antelope/sandbox-repo"),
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
        version: "^1.8.1",
      },
      config: {
        url: process.env.MONGODB_URL ?? "mongodb://127.0.0.1:27017",
        database:
          process.env.MONGODB_DATABASE ?? "dms_antelope_cloud_playground",
      },
    },
    "auth-jwt": {
      source: {
        type: "package",
        package: "@antelopejs/auth-jwt",
        version: "^1.1.2",
      },
      config: { secret: process.env.AUTH_JWT_SECRET ?? "dev" },
    },
    api: {
      source: {
        type: "package",
        package: "@antelopejs/api",
        version: "^1.7.4",
      },
      config: {
        servers: [{ protocol: "http", port: 5010 }],
        cors: { allowedOrigins: [CLIENT_URL, "http://127.0.0.1:3001"] },
      },
    },
    "file-storage-local": {
      source: {
        type: "package",
        package: "@antelopejs/file-storage-local",
        version: "^0.2.1",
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
        version: "^0.0.12",
      },
      config: {
        host: process.env.SMTP_HOST ?? "127.0.0.1",
        port: Number(process.env.SMTP_PORT ?? 1025),
        secure: false,
        defaults: { from: "DMS playground <dev@example.test>" },
      },
    },
  },
});
