import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@antelopejs/interface-core/config";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { TEST_MODULE_SOURCES } from "./antelope-modules";
import {
  API_ORIGIN,
  MONGO_BINARY_VERSION,
  MONGO_URL_VARIABLE,
  POSTGRES_URL_VARIABLE,
  SETUP_TOKEN,
  TEST_DATABASE,
  TEST_MODULE_OPTIONS,
  TEST_REPOSITORY_VARIABLE,
} from "./stack";

const API_PORT = Number(new URL(API_ORIGIN).port);
const JWT_SECRET = "test-jwt-secret".padEnd(32, "-");
const HTML_RENDER_SECRET = "test-html-render-secret";
const UNUSED_SMTP_PORT = 2525;

const postgresUrl = process.env[POSTGRES_URL_VARIABLE];

let mongod: MongoMemoryReplSet | undefined;
let storageDir: string | undefined;
let repositoryRoot: string | undefined;

/**
 * The stack `ajs module test` runs the module in: the providers the
 * playground uses, on an in-memory MongoDB and a temporary storage folder.
 * With `ANTELOPE_CLOUD_TEST_POSTGRES_URL` set, the module runs on that
 * PostgreSQL database instead. `pnpm test:backend` builds the module and the
 * tests before it starts.
 */
export default defineConfig({
  name: "dms-antelope-cloud-test",
  cacheFolder: ".antelope/cache",
  logging: { channelFilter: { "*": "warn" } },
  modules: {
    local: {
      source: { type: "local", path: ".", installCommand: [] },
      config: TEST_MODULE_OPTIONS,
    },
    dms: {
      source: TEST_MODULE_SOURCES.dms,
      config: {
        clientBaseUrl: API_ORIGIN,
        auth: { jwtSecret: JWT_SECRET },
        htmlRender: { serviceSecret: HTML_RENDER_SECRET },
      },
    },
    ...(postgresUrl
      ? {
          postgres: {
            source: TEST_MODULE_SOURCES.postgres,
            config: { url: postgresUrl },
          },
        }
      : { mongodb: { source: TEST_MODULE_SOURCES.mongodb } }),
    "event-store-database": {
      source: TEST_MODULE_SOURCES["event-store-database"],
    },
    "auth-jwt": {
      source: TEST_MODULE_SOURCES["auth-jwt"],
      config: { secret: JWT_SECRET },
    },
    api: {
      source: TEST_MODULE_SOURCES.api,
      config: {
        servers: [{ protocol: "http", host: "127.0.0.1", port: API_PORT }],
        publicBaseUrl: API_ORIGIN,
      },
    },
    "file-storage-local": {
      source: TEST_MODULE_SOURCES["file-storage-local"],
    },
    nodemailer: {
      source: TEST_MODULE_SOURCES.nodemailer,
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
      if (!postgresUrl) {
        mongod = await MongoMemoryReplSet.create({
          replSet: { count: 1 },
          binary: { version: MONGO_BINARY_VERSION },
        });
        process.env[MONGO_URL_VARIABLE] = mongod.getUri();
      }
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
          ...(mongod && {
            mongodb: {
              config: { url: mongod.getUri(), database: TEST_DATABASE },
            },
          }),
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
