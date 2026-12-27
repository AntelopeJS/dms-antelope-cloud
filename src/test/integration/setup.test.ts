import assert from "node:assert/strict";
import { basename } from "node:path";
import { z } from "zod";
import { DEFAULT_GRANTED_REPOSITORIES } from "../mock-cloud-environments";
import { readItems, signIn, withMockCloud } from "../helpers/connection";
import { englishText } from "../helpers/locale";
import { postTo, readRoute } from "../helpers/pages";
import {
  apiModule,
  PROJECT_MODULES,
  withProjectModules,
} from "../helpers/project";
import {
  GITHUB_REPOSITORY,
  newGitHubRepository,
  type TestRepository,
} from "../helpers/repository";

const CREATE_PROJECT = "POST /api/cloud/projects/";

/** The rows of the plan of a new project with Staging, in order. */
const PLANNED_ROWS = [
  "Project",
  "Production",
  "Staging",
  "Address",
  "Databases and variables",
  "Repository",
];
const API_PORT = 5010;
const MODULES = { ...PROJECT_MODULES, api: apiModule(API_PORT) };

const checklistSchema = z.object({
  checklist: z.array(
    z.object({ step: z.string(), outcome: z.string() }).passthrough(),
  ),
  warning: z.string().optional(),
});

const itemsSchema = z.object({
  items: z.array(
    z.object({
      label: z.string(),
      value: z.string(),
      detail: z.string().optional(),
    }),
  ),
});

const bannerSchema = z
  .object({
    title: z.string(),
    description: z.string().optional(),
    actions: z
      .array(z.object({ label: z.string(), to: z.string().optional() }))
      .optional(),
  })
  .nullable();

const refusalSchema = z.object({ message: z.string() });

/** The step banner's actions, with what each asks and where it lands once done. */
const applyBannerSchema = z
  .object({
    actions: z.array(
      z.object({
        label: z.string(),
        target: z.object({ redirect: z.string().optional() }),
        confirm: z
          .object({
            title: z.string().optional(),
            description: z.string().optional(),
          })
          .optional(),
      }),
    ),
  })
  .nullable();

async function readSetupItems(
  route: "/steps" | "/plan",
): Promise<z.infer<typeof itemsSchema>["items"]> {
  return (await readRoute("setup", route, itemsSchema)).items;
}

async function apply(): Promise<Response> {
  return postTo("setup", "/apply");
}

describe("First-run setup apply", () => {
  const cloud = withMockCloud();

  withProjectModules(MODULES);
  beforeEach(newGitHubRepository);

  it("plans a new project and Staging without creating anything, then applies the plan once", async () => {
    await signIn(cloud());

    await postTo("setup", "/plan/new-project", {
      slug: "Acme Blog",
      region: "us-east",
    });
    await postTo("setup", "/plan/stages", { preview: false, staging: true });
    const planned = await readSetupItems("/plan");
    const before = [...cloud().requests];
    const applied = await apply();
    const { checklist, warning } = checklistSchema.parse(await applied.json());
    const done = await readRoute("setup", "/step", bannerSchema);

    assert.equal(warning, undefined);
    assert.deepEqual(
      planned.map(({ label, value }) => [label, value]),
      [
        ["Project", "acme-blog"],
        ["Production", "Created with the project"],
        ["Staging", "env/staging"],
        ["Address", `Public on port ${API_PORT}`],
        ["Databases and variables", "In each environment"],
        ["Repository", GITHUB_REPOSITORY],
      ],
    );
    assert.equal(before.includes(CREATE_PROJECT), false);
    assert.deepEqual(
      checklist.map(({ step, outcome }) => [step, outcome]),
      [
        ["project", "created"],
        ["repository", "linked"],
        ["app", "existing"],
        ["address", "opened"],
        ["resources", "created"],
        ["connection", "connected"],
        ["variables", "existing"],
        ["environment", "existing"],
        ["environment", "created"],
        ["app", "created"],
        ["address", "existing"],
        ["resources", "created"],
        ["connection", "connected"],
        ["variables", "existing"],
      ],
    );
    assert.deepEqual(
      cloud()
        .environmentsOf("prj-acme-blog")
        .map(({ name, branch }) => [name, branch]),
      [
        ["production", "env/production"],
        ["staging", "env/staging"],
      ],
    );
    assert.deepEqual(
      cloud()
        .servicesOf("prj-acme-blog")
        .filter(({ repository }) => repository !== null)
        .map(({ environment, repository }) => [environment, repository]),
      [
        ["production", GITHUB_REPOSITORY],
        ["staging", GITHUB_REPOSITORY],
      ],
    );
    assert.equal(done?.title, "acme-blog is ready on AntelopeJS Cloud");
    assert.deepEqual(
      done?.actions?.map(({ label, to }) => [label, to]),
      [["Open Overview", "/modules/antelope-cloud/overview"]],
    );
    assert.deepEqual(
      (await readSetupItems("/steps")).map(({ value }) => value),
      ["Done", "Done", "Done", "Done", "Done", "Done"],
    );
    assert.equal((await readItems("/workspace"))[1].value, "acme-blog");
  });

  it("stops at a repository GitHub does not grant before creating anything, then a retry puts the project online", async () => {
    await signIn(cloud());
    await postTo("setup", "/plan/new-project", {
      slug: "acme-blog",
      region: "eu-central",
    });
    cloud().grantRepositories([]);

    const refused = await apply();
    const { message } = refusalSchema.parse(await refused.json());
    const createdBeforeRetry = cloud().environmentsOf("prj-acme-blog");
    cloud().grantRepositories(DEFAULT_GRANTED_REPOSITORIES);
    const retried = await apply();

    assert.deepEqual(
      [refused.status, englishText(message)],
      [
        422,
        "AntelopeJS Cloud can't see this repository yet: install the AntelopeJS Cloud GitHub App on it, then apply the plan again.",
      ],
    );
    assert.equal(retried.status, 200);
    assert.deepEqual(createdBeforeRetry, []);
    assert.equal((await readItems("/workspace"))[1].value, "acme-blog");
  });

  it("links an existing project without creating one", async () => {
    await signIn(cloud());

    await postTo("setup", "/plan/existing-project", {
      projectId: "prj-acme-shop",
    });
    const applied = await apply();
    const { checklist } = checklistSchema.parse(await applied.json());

    assert.deepEqual(checklist[0], {
      step: "project",
      projectId: "prj-acme-shop",
      outcome: "existing",
    });
    assert.equal(cloud().requests.includes(CREATE_PROJECT), false);
    assert.equal((await readItems("/workspace"))[1].value, "acme-shop");
  });
});

describe("First-run setup on a plan, in dialogs and refusals", () => {
  const cloud = withMockCloud();
  let repository: TestRepository;

  withProjectModules(MODULES);
  beforeEach(async () => {
    repository = await newGitHubRepository();
  });

  it("ends with Production only on a plan that allows one environment, and says so", async () => {
    await signIn(cloud());
    cloud().setEnvironmentAllowance(1);
    await postTo("setup", "/plan/new-project", {
      slug: "acme-blog",
      region: "eu-central",
    });
    await postTo("setup", "/plan/stages", { preview: true, staging: true });

    const applied = await apply();
    const { checklist, warning } = checklistSchema.parse(await applied.json());
    const done = await readRoute("setup", "/step", bannerSchema);

    assert.equal(applied.status, 200);
    assert.equal(warning, done?.description);
    assert.deepEqual(
      checklist
        .filter(({ step }) => step === "environment")
        .map(({ outcome }) => outcome),
      ["existing", "not_on_plan", "not_on_plan"],
    );
    assert.deepEqual(
      cloud()
        .environmentsOf("prj-acme-blog")
        .map(({ name }) => name),
      ["production"],
    );
    assert.match(
      done?.description ?? "",
      /^Preview and Staging are not on your plan.* Production receives publishes directly\.$/,
    );
    assert.deepEqual(
      (await readSetupItems("/plan"))
        .filter(({ label }) => label === "Preview" || label === "Staging")
        .map(({ value }) => value),
      ["Not on your plan", "Not on your plan"],
    );
  });

  it("refuses a malformed choice of environments and keeps the ones chosen", async () => {
    await signIn(cloud());
    await postTo("setup", "/plan/new-project", {
      slug: "acme-blog",
      region: "eu-central",
    });
    await postTo("setup", "/plan/stages", { preview: false, staging: true });

    const refused = await postTo("setup", "/plan/stages", { staging: "yes" });
    const { message } = refusalSchema.parse(await refused.json());

    assert.deepEqual(
      [refused.status, englishText(message)],
      [400, "Tick the environments to add beside Production."],
    );
    assert.deepEqual(
      (await readSetupItems("/plan")).map(({ label }) => label),
      PLANNED_ROWS,
    );
  });

  it("offers a project named after the repository's folder, in a region AntelopeJS Cloud offers", async () => {
    await signIn(cloud());

    const dialog = await readRoute(
      "setup",
      "/new-project-dialog",
      z.object({
        fields: z.array(
          z.object({ id: z.string(), defaultValue: z.unknown() }),
        ),
      }),
    );

    assert.deepEqual(
      dialog.fields.map(({ id, defaultValue }) => [id, defaultValue]),
      [
        ["slug", basename(repository.path)],
        ["region", "eu-central"],
      ],
    );
  });

  for (const [request, send, status, text] of [
    [
      "an apply before a project is chosen",
      async () => {
        await signIn(cloud());
        return apply();
      },
      409,
      "Choose a project.",
    ],
    [
      "a project planned while the workspace is not signed in",
      () =>
        postTo("setup", "/plan/new-project", {
          slug: "acme-blog",
          region: "eu-central",
        }),
      409,
      "This workspace is not signed in to AntelopeJS Cloud.",
    ],
    [
      "a project planned without a name",
      async () => {
        await signIn(cloud());
        return postTo("setup", "/plan/new-project", {
          slug: " ",
          region: "eu-central",
        });
      },
      400,
      "Name the project.",
    ],
  ] as const) {
    it(`refuses ${request}, in words the dashboard shows`, async () => {
      const response = await send();
      const { message } = refusalSchema.parse(await response.json());

      assert.deepEqual([response.status, englishText(message)], [status, text]);
    });
  }
});

describe("First-run setup on a plan that has room for one stage of two", () => {
  const cloud = withMockCloud();

  withProjectModules(MODULES);
  beforeEach(newGitHubRepository);

  it("says Staging is left out, and not that Production receives the publishes Preview now does", async () => {
    await signIn(cloud());
    cloud().setEnvironmentAllowance(2);
    await postTo("setup", "/plan/new-project", {
      slug: "acme-blog",
      region: "eu-central",
    });
    await postTo("setup", "/plan/stages", { preview: true, staging: true });

    const applied = await apply();
    const { warning } = checklistSchema.parse(await applied.json());
    const done = await readRoute("setup", "/step", bannerSchema);

    assert.deepEqual(
      [warning, done?.description],
      [
        "Staging is not on your plan: it includes no more environments.",
        "Staging is not on your plan: it includes no more environments.",
      ],
    );
  });
});

describe("First-run setup Apply plan dialog", () => {
  const cloud = withMockCloud();

  withProjectModules(MODULES);
  beforeEach(newGitHubRepository);

  it("asks before applying in a dialog that says what applying does, then lands on the Overview", async () => {
    await signIn(cloud());
    await postTo("setup", "/plan/new-project", {
      slug: "acme-blog",
      region: "eu-central",
    });

    const plan = await readRoute("setup", "/step", applyBannerSchema);
    const applyAction = plan?.actions.find(
      ({ label }) => label === "Apply plan",
    );

    assert.deepEqual(
      [
        applyAction?.confirm?.title,
        applyAction?.confirm?.description,
        applyAction?.target.redirect,
      ],
      [
        "Apply the plan?",
        "AntelopeJS Cloud creates what the plan lists. Running it again creates only what is missing.",
        "/modules/antelope-cloud/overview",
      ],
    );
  });
});
