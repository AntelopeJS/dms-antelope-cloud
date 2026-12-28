import assert from "node:assert/strict";
import { z } from "zod";
import { callApi, ownerToken, type PostBody } from "../helpers/api";
import { connectProject, withMockCloud } from "../helpers/connection";
import { deploymentsPath, readAs } from "../helpers/deployments";
import { englishText } from "../helpers/locale";
import { withManagedConnection } from "../helpers/managed";
import { routePath } from "../helpers/pages";
import { withProjectModules } from "../helpers/project";
import { resourcesPath } from "../helpers/resources";
import { variablesPath } from "../helpers/variables";

const CONNECTION_PAGE = "/modules/antelope-cloud/connection";
const SIGN_IN_REVOKED = "Your AntelopeJS Cloud sign-in was revoked";
const TOKEN_REFUSED =
  "AntelopeJS Cloud no longer accepts this environment's token";
const ISSUED_BY_CLOUD =
  "AntelopeJS Cloud issues this token for the development environment, so there is no sign-in here. In the AntelopeJS Cloud console, the owners of the workspace see the tokens of its development environments that are still accepted.";
const PROJECT_GONE =
  "The project this development environment was made for is gone.";
const STEPS_QUERY = `?environment=preview&commit=${"c".repeat(40)}`;
const TOKEN_REFUSAL =
  "AntelopeJS Cloud no longer accepts this environment's token. It issues this token for the development environment, so there is no sign-in here. In the AntelopeJS Cloud console, the owners of the workspace see the tokens of its development environments that are still accepted.";

const noticeSchema = z.object({
  title: z.string(),
  description: z.string(),
  actions: z
    .array(z.object({ label: z.string(), to: z.string().optional() }))
    .optional(),
});
const guardSchema = z.object({ emptyState: noticeSchema });
const messageSchema = z.object({ message: z.string() });
const refusalSchema = z.object({ error: z.string(), message: z.string() });

/** What a block or a dialog says, and where each of its links leads. */
type Shown = [
  title: string,
  description: string,
  links: [label: string, to: string | undefined][],
];

/** What a route refuses with: its status, its error and the text the dashboard shows for it. */
type Refused = [status: number, error: string, text: string | undefined];

/** Reads a banner, a dialog, or the empty state of a `Guard`, as the owner. */
async function shown(path: string): Promise<Shown> {
  const response = await callApi(path, await ownerToken());
  assert.equal(response.status, 200, `GET ${path}`);
  const body: unknown = await response.json();
  const { title, description, actions } =
    guardSchema.safeParse(body).data?.emptyState ?? noticeSchema.parse(body);
  return [
    title,
    description,
    (actions ?? []).map(({ label, to }) => [label, to]),
  ];
}

async function refused(path: string, body: PostBody): Promise<Refused> {
  const response = await callApi(path, await ownerToken(), body);
  const { error, message } = refusalSchema.parse(await response.json());
  return [response.status, error, englishText(message)];
}

/** A page of the project, and what it tells a person whose sign-in was revoked. */
interface ProjectPage {
  readonly name: string;
  /** The route of the block that says why the page shows nothing. */
  readonly notice: string;
  /** The route of a dialog the page blocks while it cannot read the project. */
  readonly dialog: string;
  /** A route that changes the project, and the body it takes. */
  readonly write: readonly [path: string, body: PostBody];
  readonly signIn: {
    readonly notice: string;
    readonly link: string;
    readonly dialog: string;
  };
}

const PAGES: ProjectPage[] = [
  {
    name: "Environments",
    notice: routePath("environments", "/banner"),
    dialog: routePath("environments", "/new-dialog"),
    write: [routePath("environments", "/create"), { name: "Staging" }],
    signIn: {
      notice: "Sign in again on the Connection page.",
      link: "Open Connection",
      dialog: "Sign in again on the Connection page.",
    },
  },
  {
    name: "Variables",
    notice: variablesPath("/status"),
    dialog: variablesPath("/add-dialog"),
    write: [
      variablesPath("/variables/s.svc-production-web.STRIPE_SECRET_KEY/value"),
      { value: "sk_live_replaced" },
    ],
    signIn: {
      notice: "Sign in again to read and set the variables.",
      link: "Sign in again",
      dialog: "Sign in again on the Connection page.",
    },
  },
  {
    name: "Resources",
    notice: resourcesPath("/state", "production"),
    dialog: resourcesPath("/plan-dialog", "production"),
    write: [resourcesPath("/apply", "production"), {}],
    signIn: {
      notice: "Sign in again to read what runs for each environment.",
      link: "Open Connection",
      dialog: "Sign in again to read what runs for each environment.",
    },
  },
];

describe("A token AntelopeJS Cloud refuses in an AntelopeJS Cloud development environment", () => {
  const cloud = withMockCloud();
  withManagedConnection();
  withProjectModules();

  for (const page of PAGES) {
    it(`names the environment's token on the ${page.name} page, in its dialog and in its refusal, and leads to no sign-in, as a person's revoked sign-in would`, async () => {
      cloud().revokeTokens();

      const notice = await shown(page.notice);
      const dialog = await shown(page.dialog);
      const refusal = await refused(...page.write);

      assert.deepEqual(notice, [TOKEN_REFUSED, ISSUED_BY_CLOUD, []]);
      assert.deepEqual(dialog, [TOKEN_REFUSED, ISSUED_BY_CLOUD, []]);
      assert.deepEqual(refusal, [
        409,
        "environment_token_revoked",
        TOKEN_REFUSAL,
      ]);
    });
  }

  it("says the same on the Overview and the Connection page, which promise no restart that would bring a new token", async () => {
    cloud().revokeTokens();

    const overview = await shown(routePath("overview", "/banner"));
    const connection = await shown(routePath("connection", "/banner"));

    assert.deepEqual(overview, [TOKEN_REFUSED, ISSUED_BY_CLOUD, []]);
    assert.deepEqual(connection, [TOKEN_REFUSED, ISSUED_BY_CLOUD, []]);
  });
});

describe("A project AntelopeJS Cloud no longer has", () => {
  const cloud = withMockCloud();
  withProjectModules();
  const notices = [
    ...PAGES.flatMap(({ notice, dialog }) => [notice, dialog]),
    routePath("overview", "/banner"),
  ];

  it("is chosen again by a person who signed in", async () => {
    await connectProject(cloud());
    cloud().setProjects([]);

    for (const path of notices) {
      const [, description] = await shown(path);
      assert.match(description, /Choose .* again\./, path);
    }
  });

  describe("in its development environment", () => {
    withManagedConnection();

    it("is named as gone, with no advice to choose one, which the module refuses there", async () => {
      cloud().setProjects([]);

      for (const path of notices) {
        const [, description] = await shown(path);
        assert.equal(description, PROJECT_GONE, path);
      }
      for (const path of [
        deploymentsPath("/environments"),
        deploymentsPath("/publish-steps", STEPS_QUERY),
      ]) {
        const { message } = await readAs(path, messageSchema);
        assert.equal(message, PROJECT_GONE, path);
      }
    });
  });
});

describe("A sign-in AntelopeJS Cloud revoked", () => {
  const cloud = withMockCloud();
  withProjectModules();

  for (const page of PAGES) {
    it(`tells the person to sign in again on the ${page.name} page and links the Connection page, as a development environment's token is not told`, async () => {
      await connectProject(cloud());
      cloud().revokeTokens();

      const notice = await shown(page.notice);
      const dialog = await shown(page.dialog);
      const refusal = await refused(...page.write);

      assert.deepEqual(notice, [
        SIGN_IN_REVOKED,
        page.signIn.notice,
        [[page.signIn.link, CONNECTION_PAGE]],
      ]);
      assert.deepEqual(dialog, [SIGN_IN_REVOKED, page.signIn.dialog, []]);
      assert.deepEqual(refusal, [
        409,
        "sign_in_revoked",
        "AntelopeJS Cloud refused the stored sign-in. Sign in again.",
      ]);
    });
  }

  it("keeps the Overview's link to the Connection page and the Connection page's Sign in again button", async () => {
    await connectProject(cloud());
    cloud().revokeTokens();

    const overview = await shown(routePath("overview", "/banner"));
    const connection = await shown(routePath("connection", "/banner"));

    assert.deepEqual(overview, [
      SIGN_IN_REVOKED,
      "Sign in again to see what runs where.",
      [["Open Connection", CONNECTION_PAGE]],
    ]);
    assert.deepEqual(connection, [
      SIGN_IN_REVOKED,
      "Publishing still pushes to GitHub, but can't show build status or manage environments.",
      [["Sign in again", undefined]],
    ]);
  });
});
