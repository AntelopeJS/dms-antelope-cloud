/**
 * The package sources of the modules the backend test stack installs, in the
 * file the shared Renovate preset reads, so a module release opens a bump.
 */
export const TEST_MODULE_SOURCES = {
  dms: {
    type: "package",
    package: "@antelopejs/dms",
    version: "~0.32.0",
  },
  mongodb: {
    type: "package",
    package: "@antelopejs/mongodb",
    version: "~1.10.0",
  },
  postgres: {
    type: "package",
    package: "@antelopejs/postgres",
    version: "~0.4.9",
  },
  "event-store-database": {
    type: "package",
    package: "@antelopejs/event-store-database",
    version: "~0.1.0",
  },
  "auth-jwt": {
    type: "package",
    package: "@antelopejs/auth-jwt",
    version: "^1.3.0",
  },
  api: {
    type: "package",
    package: "@antelopejs/api",
    version: "~1.10.0",
  },
  "file-storage-local": {
    type: "package",
    package: "@antelopejs/file-storage-local",
    version: "^0.3.0",
  },
  nodemailer: {
    type: "package",
    package: "@antelopejs/nodemailer",
    version: "^0.1.0",
  },
} as const;
