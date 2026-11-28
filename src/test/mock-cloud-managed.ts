import { z } from "zod";
import type { MockState, Reply } from "./mock-cloud-api";

/**
 * The token a Cloud development environment hands to a DMS: the mock accepts
 * it from the start. It reaches {@link MOCK_MANAGED_PROJECT_ID} only, or the
 * project `POST /__mock/managed-project` limits it to: the workspace's
 * endpoints and every other project answer it 403.
 */
export const MOCK_MANAGED_TOKEN = "mock-managed-token";

/** The project {@link MOCK_MANAGED_TOKEN} is limited to at start: the first project of a mock nobody configured. */
export const MOCK_MANAGED_PROJECT_ID = "prj-acme-shop";

const PROJECT_PATH = /^\/api\/cloud\/projects\/([^/]*)/;
const WORKSPACE_PATH = /^\/api\/cloud\/onboarding\//;

/** The answer to a request the managed token is not allowed to make: a 403 with its error code. */
export const MANAGED_FORBIDDEN: Reply = {
  status: 403,
  text: JSON.stringify("cloud.errors.access.forbidden"),
};

/**
 * Whether the managed token, limited to `projectId`, reaches `path`: that
 * project and what sits below it, and the services, deployments and builds,
 * which are addressed by id. The list and creation of projects, the
 * workspace's endpoints and every other project are out of its reach.
 */
export function managedReaches(projectId: string, path: string): boolean {
  if (WORKSPACE_PATH.test(path)) return false;
  const [, requested] = PROJECT_PATH.exec(path) ?? [];
  return requested === undefined || requested === projectId;
}

/** The routes below `/__mock/` that act on the managed token: all are `POST`. */
export const MANAGED_CONTROL_ROUTES: [
  string,
  (state: MockState, body: string) => Reply,
][] = [
  [
    "POST /__mock/managed-project",
    (state, body) => {
      state.managedProjectId = z
        .object({ projectId: z.string() })
        .parse(JSON.parse(body)).projectId;
      return { status: 204 };
    },
  ],
];
