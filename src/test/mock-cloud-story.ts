import type { MockDeployment, MockLogLine } from "./mock-cloud-deployments";

function commit(digit: string): string {
  return digit.repeat(40);
}

/**
 * The deployments of a mock nobody configured, on the environments of
 * `DEFAULT_PROJECTS`. Preview: #3 failed its build, #4 serves, #5 builds.
 * Production: #2 served before #3, which serves; #4 failed its health check,
 * so production still serves #3.
 */
export const DEFAULT_DEPLOYMENTS: MockDeployment[] = [
  {
    id: "dep-production-2",
    number: 2,
    environmentId: "env-production",
    status: "succeeded",
    trigger: "promotion",
    commit: commit("2"),
    branch: "env/production",
    createdAt: "2026-11-07T09:00:00.000Z",
    finishedAt: "2026-11-07T09:04:10.000Z",
    revisions: [
      {
        serviceId: "svc-production-web",
        revisionId: "rev-production-web-2",
        number: 2,
      },
      {
        serviceId: "svc-production-worker",
        revisionId: "rev-production-worker-2",
        number: 2,
      },
    ],
  },
  {
    id: "dep-production-3",
    number: 3,
    environmentId: "env-production",
    status: "succeeded",
    trigger: "promotion",
    commit: commit("3"),
    branch: "env/production",
    createdAt: "2026-11-08T09:00:00.000Z",
    finishedAt: "2026-11-08T09:03:30.000Z",
    revisions: [
      {
        serviceId: "svc-production-web",
        revisionId: "rev-production-web-3",
        number: 3,
      },
      {
        serviceId: "svc-production-worker",
        revisionId: "rev-production-worker-3",
        number: 3,
      },
    ],
  },
  {
    id: "dep-preview-3",
    number: 3,
    environmentId: "env-preview",
    status: "failed",
    trigger: "push",
    commit: commit("a"),
    branch: "env/preview",
    createdAt: "2026-11-09T08:00:00.000Z",
    finishedAt: "2026-11-09T08:01:12.000Z",
    revisions: [],
    buildFailure: "pnpm install failed: the lockfile is out of date",
  },
  {
    id: "dep-preview-4",
    number: 4,
    environmentId: "env-preview",
    status: "succeeded",
    trigger: "push",
    commit: commit("b"),
    branch: "env/preview",
    createdAt: "2026-11-09T10:00:00.000Z",
    finishedAt: "2026-11-09T10:03:00.000Z",
    revisions: [
      {
        serviceId: "svc-preview-web",
        revisionId: "rev-preview-web-4",
        number: 4,
      },
    ],
  },
  {
    id: "dep-production-4",
    number: 4,
    environmentId: "env-production",
    status: "failed",
    trigger: "promotion",
    commit: commit("4"),
    branch: "env/production",
    createdAt: "2026-11-10T08:00:00.000Z",
    finishedAt: "2026-11-10T08:05:00.000Z",
    revisions: [
      {
        serviceId: "svc-production-web",
        revisionId: "rev-production-web-4",
        number: 4,
      },
      {
        serviceId: "svc-production-worker",
        revisionId: "rev-production-worker-4",
        number: 4,
      },
    ],
  },
  {
    id: "dep-preview-5",
    number: 5,
    environmentId: "env-preview",
    status: "building",
    trigger: "push",
    commit: commit("c"),
    branch: "env/preview",
    createdAt: "2026-11-10T09:00:00.000Z",
    finishedAt: null,
    revisions: [
      {
        serviceId: "svc-preview-web",
        revisionId: "rev-preview-web-5",
        number: 5,
      },
    ],
  },
];

/** The lines each service printed before anyone read them. */
export const DEFAULT_LOGS = new Map<string, MockLogLine[]>([
  [
    "svc-production-web",
    [
      {
        at: "2026-11-10T09:30:00.000Z",
        level: "info",
        message: "Listening on port 3000",
        instance: "web-7f9c-1",
      },
      {
        at: "2026-11-10T09:30:05.000Z",
        level: "warn",
        message: "Slow query on orders took 812 ms",
        instance: "web-7f9c-1",
      },
    ],
  ],
]);
