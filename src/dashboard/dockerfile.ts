import { type FileHandle, open } from "node:fs/promises";
import { join } from "node:path";
import { cloudSettings } from "../config";

/**
 * The Dockerfile that builds the dashboard of a DMS project, at the root of
 * its repository: the DMS starter's convention.
 */
export const DASHBOARD_DOCKERFILE = "frontend.Dockerfile";

/** The port `ajs-dms start` answers on when the Dockerfile states none. */
const DEFAULT_PORT = 3000;
const MIN_PORT = 1024;
const MAX_PORT = 65_535;
/** A Dockerfile is read up to this size: its `EXPOSE` is not looked for past it. */
const READ_LIMIT_BYTES = 256 * 1024;
const EXPOSE = /^[ \t]*EXPOSE[ \t]+(\d+)(?:\/tcp)?(?=[ \t\r]|$)/gim;

/**
 * How the dashboard of the project is built on AntelopeJS Cloud: by
 * `frontend.Dockerfile`, as a service that answers on the port it exposes
 * (`public`), or not at all, the port being one AntelopeJS Cloud runs no
 * service on (`port_out_of_range`).
 */
export type DashboardBuild =
  | { readonly kind: "public"; readonly port: number }
  | { readonly kind: "port_out_of_range"; readonly port: number };

/**
 * The port a Dockerfile says its container listens on: the first port of its
 * last `EXPOSE` instruction, as the last build stage is the one that runs.
 * `null` when it exposes none as a number.
 */
export function exposedPort(dockerfile: string): number | null {
  const ports = [...dockerfile.matchAll(EXPOSE)].map(([, port]) =>
    Number(port),
  );
  return ports[ports.length - 1] ?? null;
}

/** How a dashboard that this Dockerfile builds runs on AntelopeJS Cloud. */
export function dashboardBuildOf(dockerfile: string): DashboardBuild {
  const port = exposedPort(dockerfile) ?? DEFAULT_PORT;
  return port >= MIN_PORT && port <= MAX_PORT
    ? { kind: "public", port }
    : { kind: "port_out_of_range", port };
}

async function readStart(path: string): Promise<string | null> {
  let file: FileHandle;
  try {
    file = await open(path, "r");
  } catch {
    return null;
  }
  try {
    if (!(await file.stat()).isFile()) return null;
    const buffer = Buffer.alloc(READ_LIMIT_BYTES);
    const { bytesRead } = await file.read(buffer, 0, READ_LIMIT_BYTES, 0);
    return buffer.toString("utf8", 0, bytesRead);
  } catch {
    return null;
  } finally {
    await file.close();
  }
}

/**
 * How the dashboard of the project the module publishes is built: read from
 * `frontend.Dockerfile` at the root of its work tree. `null` when the work
 * tree has no such file: the project then has no dashboard to put online.
 *
 * @param repositoryPath Root of the work tree, the module's `repositoryPath` by default
 */
export async function readDashboardBuild(
  repositoryPath: string = cloudSettings().repositoryPath,
): Promise<DashboardBuild | null> {
  const dockerfile = await readStart(
    join(repositoryPath, DASHBOARD_DOCKERFILE),
  );
  return dockerfile === null ? null : dashboardBuildOf(dockerfile);
}
