import assert from "node:assert/strict";
import { mock } from "node:test";
import timers from "node:timers/promises";
import { z } from "zod";
import {
  eventually,
  postRoute,
  readItems,
  signIn,
  withMockCloud,
} from "../helpers/connection";
import { englishText } from "../helpers/locale";
import { bannerSchema, steps } from "../helpers/managed-production";
import { postTo, readRoute } from "../helpers/pages";
import {
  GITHUB_REPOSITORY,
  git,
  newGitHubRepository,
} from "../helpers/repository";
import type { MockCloud } from "../mock-cloud";
import { DEFAULT_PROJECTS } from "../mock-cloud-api";

const SLUG = "acme-blog";
const PROJECT = `prj-${SLUG}`;
const SLUG_TAKEN =
  "409 This workspace already has a project with that name: link it instead, or choose another name.";
const CREATION = "POST /api/cloud/projects/";
const NOT_VISIBLE =
  "422 AntelopeJS Cloud can't see this repository yet: install the AntelopeJS Cloud GitHub App on it, then apply the plan again.";

const projectsSchema = z.object({
  projects: z.array(z.object({ slug: z.string() })),
});
const refusalSchema = z.object({ message: z.string() });

async function workspaceSlugs(cloud: MockCloud): Promise<string[]> {
  const response = await fetch(`${cloud.origin}/api/cloud/projects/`, {
    headers: { authorization: `Bearer ${cloud.tokens[0]}` },
  });
  return projectsSchema
    .parse(await response.json())
    .projects.map(({ slug }) => slug);
}

async function createOutOfBand(
  cloud: MockCloud,
  project: { region?: string; repository?: string } = {},
): Promise<void> {
  const response = await fetch(`${cloud.origin}/api/cloud/projects/`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${cloud.tokens[0]}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ slug: SLUG, region: "eu-central", ...project }),
  });
  if (!response.ok) throw new Error(`Creation answered ${response.status}`);
}

async function planNewProject(slug = SLUG): Promise<Response> {
  return postTo("setup", "/plan/new-project", { slug, region: "eu-central" });
}

async function described(response: Response): Promise<string> {
  const body = await response.text();
  const refusal = refusalSchema.safeParse(
    body === "" ? null : JSON.parse(body),
  );
  return `${response.status} ${refusal.success ? englishText(refusal.data.message) : body}`;
}

async function applyTwiceAtOnce(cloud: MockCloud): Promise<string[]> {
  const release = cloud.holdProjectCreations();
  const applies = [postTo("setup", "/apply"), postTo("setup", "/apply")];
  await eventually(
    async () => cloud.requests.filter((key) => key === CREATION).length,
    (count) => count === 1,
  );
  release();
  return Promise.all((await Promise.all(applies)).map(described));
}

describe("First-run setup apply, retried", () => {
  const cloud = withMockCloud();

  beforeEach(newGitHubRepository);

  it("refuses to plan a new project under a name the workspace already has, and says to link it", async () => {
    await signIn(cloud());

    const refused = await planNewProject("acme-shop");

    assert.equal(
      await described(refused),
      "409 This workspace already has a project with that name: link it instead, or choose another name.",
    );
  });

  it("publishes, on the next apply, the project AntelopeJS Cloud created for a run that never heard back", async () => {
    await signIn(cloud());
    await planNewProject();
    cloud().loseAnswers(2);

    const lost = await postTo("setup", "/apply");
    const retried = await postTo("setup", "/apply");

    assert.equal(lost.status, 502, await described(lost));
    assert.equal(retried.status, 200, await described(retried));
    assert.deepEqual(
      (await workspaceSlugs(cloud())).filter((slug) => slug === SLUG),
      [SLUG],
    );
    assert.equal((await readItems("/workspace"))[1].value, SLUG);
  });

  it("refuses, on every apply, a project someone else created under the planned name", async () => {
    await signIn(cloud());
    await planNewProject();
    await createOutOfBand(cloud());

    const refused = [
      await described(await postTo("setup", "/apply")),
      await described(await postTo("setup", "/apply")),
    ];

    assert.deepEqual(refused, [SLUG_TAKEN, SLUG_TAKEN]);
    assert.equal((await readItems("/workspace"))[1].value, "Not chosen");
  });

  it("refuses a project someone else created under the planned name after AntelopeJS Cloud refused the last apply", async () => {
    await signIn(cloud());
    await planNewProject();
    cloud().grantRepositories([]);
    const first = await described(await postTo("setup", "/apply"));
    cloud().grantRepositories([GITHUB_REPOSITORY]);
    await createOutOfBand(cloud(), { repository: GITHUB_REPOSITORY });

    const second = await described(await postTo("setup", "/apply"));

    assert.deepEqual(
      [first, second, (await readItems("/workspace"))[1].value],
      [NOT_VISIBLE, SLUG_TAKEN, "Not chosen"],
    );
  });

  it("refuses a project someone else created under the planned name after AntelopeJS Cloud refused both runs of a double-submitted apply", async () => {
    await signIn(cloud());
    await planNewProject();
    cloud().grantRepositories([]);
    const refused = await applyTwiceAtOnce(cloud());
    cloud().grantRepositories([GITHUB_REPOSITORY]);
    await createOutOfBand(cloud(), { repository: GITHUB_REPOSITORY });

    const next = await described(await postTo("setup", "/apply"));

    assert.deepEqual(
      [...refused, next, (await readItems("/workspace"))[1].value],
      [NOT_VISIBLE, NOT_VISIBLE, SLUG_TAKEN, "Not chosen"],
    );
  });

  for (const [whose, project] of [
    ["that builds from no repository", {}],
    ["in another region", { region: "us-east", repository: GITHUB_REPOSITORY }],
    [
      "in the planned region from this repository",
      { region: "eu-central", repository: GITHUB_REPOSITORY },
    ],
  ] as const) {
    it(`refuses a project someone else created under the planned name ${whose}, when the answer of the apply's creation is lost`, async () => {
      await signIn(cloud());
      await planNewProject();
      await createOutOfBand(cloud(), project);
      cloud().loseAnswers(1);

      const applied = await described(await postTo("setup", "/apply"));

      assert.deepEqual(
        [applied, (await readItems("/workspace"))[1].value],
        [SLUG_TAKEN, "Not chosen"],
      );
    });
  }

  it("publishes the project AntelopeJS Cloud created when its answer is lost on the way back", async () => {
    await signIn(cloud());
    await planNewProject();
    cloud().loseAnswers(1);

    const applied = await postTo("setup", "/apply");

    assert.equal(applied.status, 200, await described(applied));
    assert.deepEqual(
      (await workspaceSlugs(cloud())).filter((slug) => slug === SLUG),
      [SLUG],
    );
    assert.equal((await readItems("/workspace"))[1].value, SLUG);
  });

  it("answers both runs of a double-submitted apply, and the workspace holds one project", async () => {
    await signIn(cloud());
    await planNewProject();
    await postTo("setup", "/plan/stages", { preview: false, staging: true });

    const answers = await Promise.all([
      postTo("setup", "/apply"),
      postTo("setup", "/apply"),
    ]);

    assert.deepEqual(
      answers.map(({ status }) => status),
      [200, 200],
      (await Promise.all(answers.map(described))).join(" | "),
    );
    assert.deepEqual(
      (await workspaceSlugs(cloud())).filter((slug) => slug === SLUG),
      [SLUG],
    );
    assert.deepEqual(
      cloud()
        .environmentsOf(PROJECT)
        .map(({ name }) => name),
      ["production", "staging"],
    );
  });
});

describe("First-run setup apply, while AntelopeJS Cloud is still creating the project", () => {
  const cloud = withMockCloud();

  beforeEach(newGitHubRepository);

  it("answers both runs of a double-submitted apply while AntelopeJS Cloud is still creating the project, and the workspace holds one project", async () => {
    await signIn(cloud());
    await planNewProject();

    const answers = await applyTwiceAtOnce(cloud());

    assert.deepEqual(
      [
        answers.map((answer) => answer.slice(0, 3)),
        (await workspaceSlugs(cloud())).filter((slug) => slug === SLUG),
      ],
      [["200", "200"], [SLUG]],
      answers.join(" | "),
    );
  });

  for (const [what, route, body, shown] of [
    [
      "the project the owner chose",
      "/project",
      { projectId: DEFAULT_PROJECTS[0].id },
      DEFAULT_PROJECTS[0].slug,
    ],
    ["no project once the owner disconnected", "/disconnect", {}, "Not chosen"],
  ] as const) {
    it(`keeps ${what} while AntelopeJS Cloud was creating the planned one`, async () => {
      await signIn(cloud());
      await planNewProject();
      const release = cloud().holdProjectCreations();
      const apply = postTo("setup", "/apply");
      await eventually(
        async () => cloud().requests.includes(CREATION),
        Boolean,
      );

      const changed = await postRoute(route, body);
      release();
      const applied = await described(await apply);

      assert.deepEqual(
        [changed.status, applied, (await readItems("/workspace"))[1].value],
        [
          200,
          "409 The plan changed while it was applied. Apply it again.",
          shown,
        ],
      );
    });
  }

  it("says AntelopeJS Cloud is still creating the project when a creation another run started outlasts the apply's wait", async () => {
    await signIn(cloud());
    await planNewProject();
    const release = cloud().holdProjectCreations();
    const other = fetch(`${cloud().origin}/api/cloud/projects/`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${cloud().tokens[0]}`,
        "content-type": "application/json",
        "idempotency-key": "another-run",
      },
      body: JSON.stringify({ slug: SLUG, region: "eu-central" }),
    });
    await eventually(
      async () => cloud().requests.filter((key) => key === CREATION).length,
      (count) => count === 1,
    );

    const { setTimeout: sleep } = timers;
    mock.method(timers, "setTimeout", (ms: number) => sleep(ms / 20));
    const applied = await described(await postTo("setup", "/apply"));
    mock.restoreAll();
    release();
    await other;

    assert.equal(
      applied,
      "409 AntelopeJS Cloud is still creating this project. Apply the plan again in a moment.",
    );
  });
});

describe("First-run setup of an applied plan whose stage was deleted since", () => {
  const cloud = withMockCloud();

  beforeEach(newGitHubRepository);

  it("is not ready until another apply creates the stage again", async () => {
    await signIn(cloud());
    await planNewProject();
    await postTo("setup", "/plan/stages", { preview: false, staging: true });
    await postTo("setup", "/apply");
    const staging = cloud()
      .environmentsOf(PROJECT)
      .find(({ name }) => name === "staging");
    await postTo("environments", `/delete?environment=${staging?.id}`);

    const deleted = await steps();
    const applied = await postTo("setup", "/apply");

    assert.equal(applied.status, 200, await described(applied));
    assert.deepEqual(
      [deleted.slice(3), (await steps()).slice(3)],
      [
        ["Now", "Waiting", "Waiting"],
        ["Done", "Done", "Done"],
      ],
    );
  });
});

describe("First-run setup of a stage planned while the plan is applied", () => {
  const cloud = withMockCloud();

  beforeEach(newGitHubRepository);

  it("reads as not applied until another apply creates the stage", async () => {
    await signIn(cloud());
    await planNewProject();
    const release = cloud().holdProjectCreations();
    const running = postTo("setup", "/apply");
    await eventually(
      async () => cloud().requests.filter((key) => key === CREATION).length,
      (count) => count === 1,
    );
    await postTo("setup", "/plan/stages", { preview: false, staging: true });
    release();

    const first = await described(await running);
    const banner = await readRoute("setup", "/step", bannerSchema);
    await postTo("setup", "/apply");

    assert.deepEqual(
      [first.slice(0, 3), banner?.title],
      ["200", "Review the plan, then apply it"],
    );
    assert.deepEqual(
      cloud()
        .environmentsOf(PROJECT)
        .map(({ name }) => name),
      ["production", "staging"],
    );
    assert.deepEqual((await steps()).slice(3), ["Done", "Done", "Done"]);
  });
});

describe("First-run setup apply, after the repository changed", () => {
  const cloud = withMockCloud();

  it("refuses the project its key created from the repository published before, as a name the workspace has", async () => {
    const { path, origin } = await newGitHubRepository();
    await signIn(cloud());
    await planNewProject();
    cloud().loseAnswers(2);
    const lost = await described(await postTo("setup", "/apply"));
    const moved = "https://github.com/acme/acme-blog.git";
    await git(path, "remote", "set-url", "origin", moved);
    await git(path, "config", `url.${origin}.insteadOf`, moved);

    const next = await described(await postTo("setup", "/apply"));

    assert.deepEqual(
      [lost.slice(0, 3), next, (await readItems("/workspace"))[1].value],
      ["502", SLUG_TAKEN, "Not chosen"],
    );
  });
});

describe("First-run setup apply, after the plan's project was published", () => {
  const cloud = withMockCloud();

  beforeEach(newGitHubRepository);

  it("asks for the project again once the plan's own project is disconnected, and creates none on an apply", async () => {
    await signIn(cloud());
    await planNewProject();
    await postTo("setup", "/apply");
    await postRoute("/disconnect");
    const creations = () =>
      cloud().requests.filter((key) => key === CREATION).length;
    const before = creations();

    const again = await described(await postTo("setup", "/apply"));

    assert.deepEqual(
      [(await steps()).slice(0, 2), again, creations()],
      [["Done", "Now"], "409 Choose a project.", before],
    );
  });

  it("refuses a project someone else created under the planned name once the plan's own project is disconnected and gone", async () => {
    await signIn(cloud());
    await planNewProject();
    const first = await described(await postTo("setup", "/apply"));
    await postRoute("/disconnect");
    cloud().setProjects([]);
    await createOutOfBand(cloud(), { repository: GITHUB_REPOSITORY });

    const planned = await described(await planNewProject());
    const second = await described(await postTo("setup", "/apply"));

    assert.deepEqual(
      [
        first.slice(0, 3),
        planned.slice(0, 3),
        second,
        (await readItems("/workspace"))[1]?.value,
      ],
      ["200", "409", "409 Choose a project.", "Not chosen"],
    );
  });

  it("refuses a project of another region the owner chose under the planned name while the apply's creation was on its way", async () => {
    await signIn(cloud());
    await planNewProject();
    const release = cloud().holdProjectCreations();
    const apply = postTo("setup", "/apply");
    await eventually(
      async () => cloud().requests.filter((key) => key === CREATION).length,
      (count) => count === 1,
    );
    cloud().setProjects([
      ...DEFAULT_PROJECTS,
      {
        id: PROJECT,
        slug: SLUG,
        status: "active",
        region: "us-east",
        environments: [],
      },
    ]);
    await postRoute("/project", { projectId: PROJECT });
    release();

    assert.deepEqual(
      [await described(await apply), cloud().linkedRepository(PROJECT)],
      [SLUG_TAKEN, null],
    );
  });
});
