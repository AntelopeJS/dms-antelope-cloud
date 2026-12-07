/**
 * The package sources of the modules the backend test stack installs, in the
 * file the shared Renovate preset reads, so a module release opens a bump.
 */
export const TEST_MODULE_SOURCES = {
  dms: {
    type: "package",
    package: "@antelopejs/dms",
    version: "0.25.11-next.1323.gb7fb007",
  },
  mongodb: {
    type: "package",
    package: "@antelopejs/mongodb",
    version: "1.8.16-next.266.gd45e3b5",
  },
  "auth-jwt": {
    type: "package",
    package: "@antelopejs/auth-jwt",
    version: "^1.1.2",
  },
  api: {
    type: "package",
    package: "@antelopejs/api",
    version: "1.7.13-next.205.g93a2765",
  },
  "file-storage-local": {
    type: "package",
    package: "@antelopejs/file-storage-local",
    version: "^0.2.1",
  },
  nodemailer: {
    type: "package",
    package: "@antelopejs/nodemailer",
    version: "^0.0.16",
  },
} as const;
