import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@antelopejs/interface-core/config";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import {
  API_ORIGIN,
  MOCK_CLOUD_PORT,
  MONGO_BINARY_VERSION,
  MONGO_URL_VARIABLE,
  SETUP_TOKEN,
  TEST_DATABASE,
  TEST_FOLLOW_INTERVAL_MS,
  TEST_SECRET_KEY,
  TEST_REPOSITORY_VARIABLE,
} from "./stack";

const API_PORT = Number(new URL(API_ORIGIN).port);
const JWT_SECRET = "test-jwt-secret";
const HTML_RENDER_SECRET = "test-html-render-secret";
const UNUSED_SMTP_PORT = 2525;
const TEST_FOLLOW_LIMIT_MS = 5_000;

let mongod: MongoMemoryReplSet | undefined;
let storageDir: string | undefined;
let repositoryRoot: string | undefined;

/**
 * The stack `ajs module test` runs the module in: the providers the
 * playground uses, on an in-memory MongoDB and a temporary storage folder.
 * `pnpm test:backend` builds the module and the tests before it starts.
 */
export default defineConfig({
  name: "dms-antelope-cloud-test",
  cacheFolder: ".antelope/cache",
  logging: { channelFilter: { "*": "warn" } },
  modules: {
    local: {
      source: { type: "local", path: ".", installCommand: [] },
      config: {
        apiUrl: `http://127.0.0.1:${MOCK_CLOUD_PORT}`,
        secretKey: TEST_SECRET_KEY,
        promotionFollow: {
          intervalMs: TEST_FOLLOW_INTERVAL_MS,
          limitMs: TEST_FOLLOW_LIMIT_MS,
        },
      },
    },
    dms: {
      source: {
        type: "package",
        package: "@antelopejs/dms",
        version: ">=0.22.0 <0.23.0",
      },
      config: {
        clientBaseUrl: API_ORIGIN,
        auth: { jwtSecret: JWT_SECRET },
        htmlRender: { serviceSecret: HTML_RENDER_SECRET },
      },
    },
    mongodb: {
      source: {
        type: "package",
        package: "@antelopejs/mongodb",
        version: "~1.8.4",
      },
    },
    "auth-jwt": {
      source: {
        type: "package",
        package: "@antelopejs/auth-jwt",
        version: "^1.1.2",
      },
      config: { secret: JWT_SECRET },
    },
    api: {
      source: {
        type: "package",
        package: "@antelopejs/api",
        version: "~1.7.5",
      },
      config: {
        servers: [{ protocol: "http", host: "127.0.0.1", port: API_PORT }],
        publicBaseUrl: API_ORIGIN,
      },
    },
    "file-storage-local": {
      source: {
        type: "package",
        package: "@antelopejs/file-storage-local",
        version: "^0.2.1",
      },
    },
    nodemailer: {
      source: {
        type: "package",
        package: "@antelopejs/nodemailer",
        version: "^0.0.12",
      },
      config: {
        host: "127.0.0.1",
        port: UNUSED_SMTP_PORT,
        secure: false,
        defaults: { from: "antelope-cloud@test.local" },
      },
    },
  },
  test: {
    folder: "dist-test/test",
    async setup() {
      process.env.DMS_SETUP_TOKEN = SETUP_TOKEN;
      mongod = await MongoMemoryReplSet.create({
        replSet: { count: 1 },
        binary: { version: MONGO_BINARY_VERSION },
      });
      process.env[MONGO_URL_VARIABLE] = mongod.getUri();
      storageDir = await mkdtemp(join(tmpdir(), "antelope-cloud-storage-"));
      repositoryRoot = await mkdtemp(join(tmpdir(), "antelope-cloud-repo-"));
      const repositoryPath = join(repositoryRoot, "project");
      const gitConfig = join(repositoryRoot, "gitconfig");
      await writeFile(gitConfig, "");
      process.env[TEST_REPOSITORY_VARIABLE] = repositoryPath;
      process.env.GIT_CONFIG_GLOBAL = gitConfig;
      process.env.GIT_CONFIG_NOSYSTEM = "1";
      return {
        modules: {
          local: { config: { repositoryPath } },
          mongodb: {
            config: { url: mongod.getUri(), database: TEST_DATABASE },
          },
          "file-storage-local": {
            config: {
              storagePath: storageDir,
              baseUrl: API_ORIGIN,
              defaultVisibility: "private",
            },
          },
        },
      };
    },
    async cleanup() {
      await mongod?.stop();
      if (storageDir) await rm(storageDir, { recursive: true, force: true });
      if (repositoryRoot) {
        await rm(repositoryRoot, { recursive: true, force: true });
      }
    },
  },
});
