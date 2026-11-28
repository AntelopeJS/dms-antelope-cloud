import assert from "node:assert/strict";
import type { CloudRead } from "../../connection/cloud";
import { type CloudProject, remoteAnswer } from "../../connection/content";
import type { ConnectionView } from "../../connection/view";
import {
  oneEnvironmentHint,
  overviewBanner,
  pipelineItems,
  summaryItems,
} from "../../overview/content";
import { SETUP_PAGE_SLUG } from "../../pages/slugs";
import { deployed, environment } from "../helpers/environments";

const CONNECTED = {
  state: "connected",
  managed: false,
  workspace: { id: "ws-acme", name: "Acme" },
  projectId: "prj-acme-shop",
  connectedBy: "Camille Laurent",
  connectedAt: new Date("2026-11-10T10:00:00Z"),
} as const satisfies ConnectionView;

const ACME_SHOP: CloudRead<CloudProject> = {
  kind: "ok",
  value: {
    id: "prj-acme-shop",
    slug: "acme-shop",
    region: "eu-central",
    environments: [],
  },
};

describe("Overview page content", () => {
  it("shows what each stage serves, a stage that serves nothing, and a failed build", () => {
    const items = pipelineItems({
      kind: "ok",
      value: [
        environment("production", {
          serving: deployed(2, "a71d09b2c4e6f8a0b1c3d5e7f9a2b4c6d8e0f1a3"),
          target: { ...deployed(11), status: "failed" },
        }),
        environment("staging", { state: "waiting" }),
        environment("qa"),
      ],
    });

    assert.deepEqual(
      items.map(({ eyebrow, value, detail, detailTone }) => [
        eyebrow,
        value,
        detail,
        detailTone,
      ]),
      [
        ["01 · Staging", "Nothing yet", "Waiting", undefined],
        [
          "02 · Production",
          "#2 · a71d09b",
          "#11 failed · #2 keeps the traffic",
          "error",
        ],
      ],
    );
  });

  it("hints at a Staging environment only for a project with one environment", () => {
    const one = oneEnvironmentHint({
      kind: "ok",
      value: [environment("production")],
    });
    const two = oneEnvironmentHint({
      kind: "ok",
      value: [environment("staging"), environment("production")],
    });

    assert.equal(
      one?.description,
      "Production receives publishes directly. Add a Staging environment to check a version before it goes live.",
    );
    assert.equal(two, null);
  });

  it("asks a signed-in workspace without a project to put it online, and says when AntelopeJS Cloud cannot be read", () => {
    assert.deepEqual(
      [
        overviewBanner({ ...CONNECTED, projectId: null }, "ok", false)?.title,
        overviewBanner(CONNECTED, "revoked", false)?.title,
        overviewBanner(CONNECTED, "ok", false),
        overviewBanner({ state: "disconnected" }, "ok", false),
      ],
      [
        "Put this project online with AntelopeJS Cloud",
        "Your AntelopeJS Cloud sign-in was revoked",
        null,
        null,
      ],
    );
  });

  it("sums up the workspace, the project, its region and the repository it builds from", () => {
    const linked = summaryItems(CONNECTED, ACME_SHOP, {
      kind: "ok",
      value: "acme/acme-shop",
    });
    const unlinked = summaryItems(CONNECTED, ACME_SHOP, {
      kind: "ok",
      value: null,
    });

    assert.deepEqual(
      linked.map(({ label, value, to }) => [label, value, to]),
      [
        ["Workspace", "Acme", undefined],
        ["Project", "acme-shop", undefined],
        ["Region", "eu-central", undefined],
        ["Repository", "acme/acme-shop", "https://github.com/acme/acme-shop"],
      ],
    );
    assert.equal(unlinked[unlinked.length - 1].value, "Not linked");
  });

  for (const [why, repository, command] of [
    [
      "without a remote",
      { remote: null, branch: "develop" },
      "git remote add origin git@github.com:<owner>/<name>.git\ngit push -u origin develop",
    ],
    [
      "whose origin is not on GitHub",
      {
        remote: { label: "gitlab.example.test:acme/shop", webUrl: null },
        branch: null,
      },
      "git remote set-url origin git@github.com:<owner>/<name>.git\ngit push -u origin main",
    ],
  ] as const) {
    it(`gives the commands that put a repository ${why} on GitHub`, () => {
      assert.deepEqual(remoteAnswer(repository), {
        remote: false,
        emptyState: { code: { language: "shell", content: command } },
      });
    });
  }

  it("reads a GitHub origin as a remote AntelopeJS Cloud builds from", () => {
    assert.deepEqual(
      remoteAnswer({
        remote: {
          label: "acme/acme-shop",
          webUrl: "https://github.com/acme/acme-shop",
        },
        branch: "main",
      }),
      { remote: true },
    );
  });
});

describe("Overview banner of a managed connection", () => {
  it("leads a managed connection to the first-run setup until its plan is applied, though its project is always chosen", () => {
    const managed: ConnectionView = {
      state: "connected",
      managed: true,
      projectId: "prj-acme-shop",
    };

    assert.deepEqual(
      [
        overviewBanner(managed, "ok", false)?.actions,
        overviewBanner(managed, "ok", true),
      ],
      [[{ label: "Open first-run setup", to: SETUP_PAGE_SLUG }], null],
    );
  });
});
