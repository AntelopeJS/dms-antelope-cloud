import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import {
  eventually,
  postRoute,
  signIn,
  withMockCloud,
} from "../helpers/connection";
import { configureHost } from "../helpers/host";
import { englishText } from "../helpers/locale";
import { postTo } from "../helpers/pages";
import { PUBLISH_REQUEST, requestPublish } from "../helpers/publishing";
import {
  beforeOriginAnswers,
  git,
  heldBy,
  installHook,
  newRepository,
  type PipelineCommits,
  pushPipeline,
  refObject,
  type TestRepository,
  writeFiles,
} from "../helpers/repository";
import type { MockEnvironmentInput } from "../mock-cloud";
import { TEST_FOLLOW_INTERVAL_MS } from "../stack";

const PROJECT = "prj-acme-shop";
const PROMOTION_REQUEST = `POST /api/cloud/projects/${PROJECT}/environments/env-production/promotion`;
const PRODUCTION_REF = "refs/heads/env/production";
const FOLLOW_LIMIT_MS = 1_000;
/** Three clicks this far apart outlast {@link FOLLOW_LIMIT_MS}, while two do not. */
const CLICK_GAP_MS = 600;

const ALREADY_SERVING_TEXT =
  "409 The next environment already serves this version, so there is nothing to promote.";

const refusalSchema = z.object({ message: z.string() });

function stagingThenProduction(
  commits: PipelineCommits,
  production: Partial<MockEnvironmentInput> = {},
): MockEnvironmentInput[] {
  return [
    {
      id: "env-staging",
      name: "staging",
      branch: "env/staging",
      serving: { number: 5, commit: commits.staging },
    },
    {
      id: "env-production",
      name: "production",
      branch: "env/production",
      isProtected: true,
      serving: { number: 2, commit: commits.production },
      services: ["web"],
      ...production,
    },
  ];
}

async function described(response: Response): Promise<string> {
  const body = await response.text();
  const refusal = refusalSchema.safeParse(
    body === "" ? null : JSON.parse(body),
  );
  return refusal.success
    ? `${response.status} ${englishText(refusal.data.message)}`
    : `${response.status}`;
}

describe("Environments page promotion of a commit origin's branch holds already", () => {
  const cloud = withMockCloud();
  let repository: TestRepository;
  let commits: PipelineCommits;

  async function promoteStaging(): Promise<string> {
    return described(
      await postTo("environments", "/promote?environment=env-staging"),
    );
  }

  function productionServes(): string | null | undefined {
    return cloud()
      .environmentsOf(PROJECT)
      .find(({ id }) => id === "env-production")?.serving?.commit;
  }

  async function putStagingOnOrigin(): Promise<void> {
    await git(
      repository.path,
      "push",
      "--quiet",
      "--force",
      "origin",
      `${commits.staging}:${PRODUCTION_REF}`,
    );
    await installHook(repository, "pre-push", "exit 1");
  }

  beforeEach(async () => {
    repository = await newRepository();
    commits = await pushPipeline(repository.path);
    await signIn(cloud());
    await postRoute("/project", { projectId: PROJECT });
    cloud().setEnvironments(PROJECT, stagingThenProduction(commits));
  });

  it("asks AntelopeJS Cloud to build the commit again once the build its push started failed", async () => {
    cloud().failNextBuild();
    const first = await promoteStaging();
    cloud().push("env/production", commits.staging);

    const retried = await promoteStaging();

    assert.deepEqual(
      [
        first,
        retried,
        cloud().requests.includes(PROMOTION_REQUEST),
        productionServes(),
      ],
      ["202", "202", true, commits.staging],
    );
  });

  it("refuses to promote the version the next stage serves already, and asks AntelopeJS Cloud nothing", async () => {
    await putStagingOnOrigin();
    cloud().setEnvironments(
      PROJECT,
      stagingThenProduction(commits, {
        serving: { number: 11, commit: commits.staging },
      }),
    );

    const refused = await promoteStaging();

    assert.deepEqual(
      [refused, cloud().requests.includes(PROMOTION_REQUEST)],
      [ALREADY_SERVING_TEXT, false],
    );
  });

  it("pushes nothing and asks AntelopeJS Cloud nothing while the deployment of that commit is under way", async () => {
    await putStagingOnOrigin();
    cloud().setEnvironments(
      PROJECT,
      stagingThenProduction(commits, {
        target: { number: 11, commit: commits.staging, status: "building" },
      }),
    );

    const promoted = await promoteStaging();

    assert.deepEqual(
      [
        promoted,
        cloud().requests.includes(PROMOTION_REQUEST),
        await refObject(repository.origin, PRODUCTION_REF),
      ],
      ["202", false, commits.staging],
    );
  });
});

describe("Environments page promotion of a commit to a stage that tracks no branch", () => {
  const cloud = withMockCloud();
  let commits: PipelineCommits;

  async function promoteStaging(): Promise<string> {
    return described(
      await postTo("environments", "/promote?environment=env-staging"),
    );
  }

  function promotionRequests(): number {
    return cloud().requests.filter((request) => request === PROMOTION_REQUEST)
      .length;
  }

  function production(state: Partial<MockEnvironmentInput>): void {
    cloud().setEnvironments(
      PROJECT,
      stagingThenProduction(commits, { branch: null, ...state }),
    );
  }

  beforeEach(async () => {
    const repository = await newRepository();
    commits = await pushPipeline(repository.path);
    await signIn(cloud());
    await postRoute("/project", { projectId: PROJECT });
  });

  it("refuses the version the stage serves already, and asks AntelopeJS Cloud for no build", async () => {
    production({ serving: { number: 11, commit: commits.staging } });

    const refused = await promoteStaging();

    assert.deepEqual([refused, promotionRequests()], [ALREADY_SERVING_TEXT, 0]);
  });

  it("asks AntelopeJS Cloud for no second build while the deployment of that commit is under way", async () => {
    production({
      target: { number: 11, commit: commits.staging, status: "building" },
    });

    const promoted = await promoteStaging();

    assert.deepEqual([promoted, promotionRequests()], ["202", 0]);
  });

  it("asks AntelopeJS Cloud for one build when the promotion is double-clicked", async () => {
    production({});

    const answers = await Promise.all([promoteStaging(), promoteStaging()]);

    assert.deepEqual(
      [answers.sort(), promotionRequests()],
      [["202", ALREADY_SERVING_TEXT], 1],
    );
  });
});

describe("Environments page promotion beside another promotion or a publish", () => {
  const cloud = withMockCloud();
  let repository: TestRepository;
  let commits: PipelineCommits;

  async function promoteStaging(): Promise<string> {
    return described(
      await postTo("environments", "/promote?environment=env-staging"),
    );
  }

  beforeEach(async () => {
    repository = await newRepository();
    commits = await pushPipeline(repository.path);
    await signIn(cloud());
    await postRoute("/project", { projectId: PROJECT });
    cloud().setEnvironments(PROJECT, stagingThenProduction(commits));
  });

  afterEach(() => configureHost());

  it("answers both clicks of a double-clicked promotion, puts the commit on origin, and asks AntelopeJS Cloud for no build before the push reaches it", async () => {
    const answers = await Promise.all([promoteStaging(), promoteStaging()]);

    assert.deepEqual(
      [
        ...answers,
        await refObject(repository.origin, PRODUCTION_REF),
        cloud().requests.includes(PROMOTION_REQUEST),
      ],
      ["202", "202", commits.staging, false],
    );
  });

  it("asks AntelopeJS Cloud for the build once the first push's follower ran out, however often the owner clicked since", async () => {
    configureHost({
      promotionFollow: {
        intervalMs: TEST_FOLLOW_INTERVAL_MS,
        limitMs: FOLLOW_LIMIT_MS,
      },
    });
    const answers = [await promoteStaging()];
    await sleep(CLICK_GAP_MS);
    answers.push(await promoteStaging());
    await sleep(CLICK_GAP_MS);
    answers.push(await promoteStaging());

    assert.deepEqual(
      [answers, cloud().requests.includes(PROMOTION_REQUEST)],
      [["202", "202", "202"], true],
    );
  });

  it("refuses a publish asked for while a promotion reads origin, and the promotion goes through", async () => {
    const reading = join(repository.path, ".git", "promotion-reads-origin");
    const gate = heldBy(repository);
    await beforeOriginAnswers(
      repository,
      "upload-pack",
      `touch "${reading}"\n${gate.wait}`,
    );
    await writeFiles(repository.path, { "pages/quotes.ts": "quotes\n" });

    const promotion = promoteStaging();
    await eventually(
      () =>
        access(reading).then(
          () => true,
          () => false,
        ),
      (started) => started,
    );
    const publish = await requestPublish({
      ...PUBLISH_REQUEST,
      environment: "staging",
    });
    await gate.open();

    assert.deepEqual(
      [
        publish.status,
        publish.refusal?.message,
        await promotion,
        await refObject(repository.origin, PRODUCTION_REF),
      ],
      [
        409,
        "A promotion is moving an environment branch. Wait for it to finish, then publish again.",
        "202",
        commits.staging,
      ],
    );
  });
});
