import assert from "node:assert/strict";
import type { Repository } from "../../connection/repository";
import type { ConnectionView } from "../../connection/view";
import {
  currentStep,
  type SetupFacts,
  type SetupStepId,
  setupSteps,
} from "../../setup/steps";

function connected(
  projectId: string | null,
  connectedBy: string | null = "Camille Laurent",
): ConnectionView {
  return {
    state: "connected",
    managed: false,
    workspace: { id: "ws-acme", name: "Acme" },
    projectId,
    connectedBy,
    connectedAt: new Date("2026-11-10T10:00:00Z"),
  };
}

const CONNECTED = connected(null);

const PENDING: ConnectionView = {
  state: "pending",
  userCode: "WDJB-MJHT",
  verificationUri: "https://console.example.test/device",
  verificationUriComplete:
    "https://console.example.test/device?user_code=WDJB-MJHT",
  startedAt: new Date("2026-11-10T10:00:00Z"),
  expiresAt: new Date("2026-11-10T10:15:00Z"),
};

const GITHUB: Repository = {
  remote: {
    label: "acme/acme-shop",
    webUrl: "https://github.com/acme/acme-shop",
  },
  branch: "develop",
};

const NO_REMOTE: Repository = { remote: null, branch: "develop" };

const NEW_PROJECT = { slug: "acme-shop", region: "eu-central", isNew: true };

const APPLIED_TO = "prj-acme-shop";

const READY: SetupFacts = {
  connection: CONNECTED,
  revoked: false,
  project: NEW_PROJECT,
  repository: GITHUB,
  appliedTo: null,
  address: { kind: "public", port: 5010 },
  dashboard: null,
  storage: { kind: "none" },
  repositoryLink: { kind: "unchecked" },
  lacks: { kind: "unchecked" },
  failed: false,
};

const APPLIED: SetupFacts = {
  ...READY,
  connection: connected(APPLIED_TO),
  appliedTo: APPLIED_TO,
};

const STATUS_LETTERS = new Map([
  ["done", "d"],
  ["current", "c"],
  ["blocked", "b"],
]);

const CASES: [string, SetupFacts, SetupStepId, string, string][] = [
  [
    "a workspace not signed in starts at Connect",
    { ...READY, connection: { state: "disconnected" }, project: null },
    "connect",
    "cbbbbb",
    "Sign in with your AntelopeJS Cloud account",
  ],
  [
    "a pending sign-in stays at Connect while the code waits",
    { ...READY, connection: PENDING },
    "connect",
    "cbbbbb",
    "Waiting for approval",
  ],
  [
    "a signed-in workspace without a project is at Project",
    { ...READY, project: null },
    "project",
    "dcbbbb",
    "Create one, or link one the workspace has",
  ],
  [
    "a planned project without a GitHub remote is at Repository",
    { ...READY, repository: NO_REMOTE },
    "repository",
    "ddcbbb",
    "No GitHub remote",
  ],
  [
    "a planned project with its GitHub remote is at Plan",
    READY,
    "plan",
    "dddcbb",
    "Review what AntelopeJS Cloud creates",
  ],
  [
    "a plan applied to the project the workspace publishes is done",
    APPLIED,
    "done",
    "dddddd",
    "acme-shop is ready on AntelopeJS Cloud",
  ],
  [
    "a plan applied to another project than the one published is back at Plan",
    { ...APPLIED, connection: connected("prj-acme-news") },
    "plan",
    "dddcbb",
    "Review what AntelopeJS Cloud creates",
  ],
  [
    "an applied plan whose Production still lacks its app is back at Plan, and not ready",
    {
      ...APPLIED,
      lacks: {
        kind: "read",
        environments: [{ name: "production", lacks: [{ kind: "app" }] }],
        deploys: [],
      },
    },
    "plan",
    "dddcbb",
    "Production lacks its app.",
  ],
  [
    "an applied plan whose Production lacks only a variable the person sets is done",
    {
      ...APPLIED,
      lacks: {
        kind: "read",
        environments: [
          {
            name: "production",
            lacks: [
              {
                kind: "variable",
                serviceName: "app",
                key: "STRIPE_SECRET_KEY",
                source: "yours",
              },
            ],
          },
        ],
        deploys: [],
      },
    },
    "done",
    "dddddd",
    "acme-shop is ready on AntelopeJS Cloud",
  ],
  [
    "an applied plan whose environments AntelopeJS Cloud did not answer for is not confirmed",
    { ...APPLIED, lacks: { kind: "unread" } },
    "plan",
    "dddcbb",
    "AntelopeJS Cloud did not answer, so what the environments hold is not confirmed",
  ],
  [
    "a project that builds another repository than this DMS works on is stuck at Repository",
    { ...READY, repositoryLink: { kind: "differs", linked: "acme/other" } },
    "repository",
    "ddcbbb",
    "AntelopeJS Cloud builds acme/other, this DMS works on acme/acme-shop",
  ],
  [
    "an applied plan whose workspace signed out is back at Connect",
    { ...APPLIED, connection: { state: "disconnected" } },
    "connect",
    "cbbbbb",
    "Sign in with your AntelopeJS Cloud account",
  ],
];

describe("first-run setup steps", () => {
  for (const [situation, facts, step, statuses, summary] of CASES) {
    it(`${situation}`, () => {
      const steps = setupSteps(facts);

      assert.equal(currentStep(steps), step);
      assert.equal(
        steps.map(({ status }) => STATUS_LETTERS.get(status)).join(""),
        statuses,
      );
      assert.equal(steps.find(({ id }) => id === step)?.summary, summary);
    });
  }

  it("names the six steps in order, with what each holds once done", () => {
    const steps = setupSteps(APPLIED);

    assert.deepEqual(
      steps.map(({ label, summary }) => [label, summary]),
      [
        ["Connect", "Acme · Camille Laurent"],
        ["Project", "acme-shop · eu-central · new"],
        ["Repository", "acme/acme-shop · develop"],
        ["Plan", "Applied"],
        ["Apply", "Done: running it again creates only what is missing"],
        ["Done", "acme-shop is ready on AntelopeJS Cloud"],
      ],
    );
  });

  it("names the workspace alone once the user who signed it in is deleted", () => {
    const [connect] = setupSteps({
      ...READY,
      connection: connected(null, null),
    });

    assert.equal(connect.summary, "Acme");
  });

  it("says what the apply does for each kind of project", () => {
    const applyOf = (facts: SetupFacts) => setupSteps(facts)[4].summary;
    const existing = { ...NEW_PROJECT, isNew: false };

    assert.deepEqual(
      [
        applyOf(READY),
        applyOf({ ...READY, project: existing }),
        applyOf({
          ...READY,
          project: existing,
          connection: {
            state: "connected",
            managed: true,
            projectId: APPLIED_TO,
          },
        }),
      ],
      [
        "Creates the project, its environments and the repository link",
        "Creates the environments you add and links the repository",
        "Creates what the environments of the project lack",
      ],
    );
  });

  it("says the project is ready only once the plan is applied", () => {
    const [, project, , , , done] = setupSteps(READY);

    assert.deepEqual(
      [project.summary, done.summary],
      ["acme-shop · eu-central · new", "Once the plan is applied"],
    );
  });
});
