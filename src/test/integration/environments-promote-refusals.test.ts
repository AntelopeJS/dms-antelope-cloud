import assert from "node:assert/strict";
import { z } from "zod";
import { postRoute, signIn, withMockCloud } from "../helpers/connection";
import { englishText } from "../helpers/locale";
import { postTo, readRoute } from "../helpers/pages";
import {
  PUBLISH_REQUEST,
  requestPublish,
  waitForJob,
} from "../helpers/publishing";
import {
  beforeOriginAnswers,
  emptyProject,
  git,
  heldBy,
  installHook,
  newRepository,
  originBranch,
  type PipelineCommits,
  pushFromAnotherClone,
  pushPipeline,
  refObject,
  type TestRepository,
  writeFiles,
} from "../helpers/repository";
import type { MockCloud, MockEnvironmentInput } from "../mock-cloud";

const PROJECT = "prj-acme-shop";
const PROMOTION_REQUEST = `POST /api/cloud/projects/${PROJECT}/environments/env-production/promotion`;
const PRODUCTION_REF = "refs/heads/env/production";
const PUSH_REFUSED =
  "Origin refused to move the next environment's branch: it moved since this server read it, or this server cannot push there. Promote again.";
const SHARED_BRANCH =
  "Another environment of this project tracks the next environment's branch too, so the push would deploy it as well. Point each environment at its own env/ branch to promote to it.";
const ANOTHER_ENVIRONMENT_BRANCH =
  "The next environment tracks the env/ branch of another environment, and a promotion pushes only the branch named after the environment it goes to. Point it at its own env/ branch to promote to it.";

const refusalSchema = z.object({ message: z.string() });
const rowsSchema = z.object({
  results: z.array(z.object({ servedCommit: z.string().nullish() })),
});
const dialogSchema = z.object({
  title: z.string(),
  blocked: z.boolean().optional(),
});

function stagingThenProduction(
  commits: PipelineCommits,
  staging: string,
  productionBranch: string,
): MockEnvironmentInput[] {
  return [
    {
      id: "env-staging",
      name: "staging",
      branch: "env/staging",
      serving: { number: 5, commit: staging },
    },
    {
      id: "env-production",
      name: "production",
      branch: productionBranch,
      isProtected: true,
      serving: { number: 2, commit: commits.production },
      services: ["web"],
    },
  ];
}

interface Refusal {
  request: string;
  arrange(
    repository: TestRepository,
    commits: PipelineCommits,
    cloud: MockCloud,
  ): Promise<void>;
  text: string;
}

const NOT_COMMIT_IDS: [string, (staging: string) => string][] = [
  ["a ref name", () => "HEAD"],
  ["a short commit id", (staging) => staging.slice(0, 7)],
];

const REFUSALS: Refusal[] = [
  {
    request: "a promotion from a folder that is not a git repository",
    arrange: async () => {
      await emptyProject();
    },
    text: "The folder this DMS publishes is not the root of a git repository, so the promotion cannot move the next environment's branch.",
  },
  {
    request: "a promotion from a repository without origin",
    arrange: async (repository) => {
      await git(repository.path, "remote", "remove", "origin");
    },
    text: "The repository this DMS publishes has no origin that answers, so the promotion cannot move the next environment's branch.",
  },
  {
    request: "a promotion of a commit this repository does not have",
    arrange: async (repository, commits, cloud) => {
      await pushFromAnotherClone(repository);
      const elsewhere = await originBranch(repository.path, "develop");
      cloud.setEnvironments(
        PROJECT,
        stagingThenProduction(commits, elsewhere ?? "", "env/production"),
      );
    },
    text: "The repository this DMS publishes does not have the commit to promote. Fetch origin, then promote again.",
  },
  ...NOT_COMMIT_IDS.map(([what, serving]): Refusal => ({
    request: `a promotion of a version AntelopeJS Cloud names by ${what}`,
    arrange: async (_repository, commits, cloud) => {
      cloud.setEnvironments(
        PROJECT,
        stagingThenProduction(
          commits,
          serving(commits.staging),
          "env/production",
        ),
      );
    },
    text: "This environment serves no version built from a commit, so there is nothing to promote.",
  })),
  {
    request:
      "a promotion to an environment that tracks a branch publishing never moves",
    arrange: async (_repository, commits, cloud) => {
      cloud.setEnvironments(
        PROJECT,
        stagingThenProduction(commits, commits.staging, "main"),
      );
    },
    text: "The next environment tracks a branch that is not an env/ branch, and publishing moves only env/ branches. Point it at its env/ branch to promote to it.",
  },
  {
    request:
      "a promotion to an environment whose branch another environment tracks too",
    arrange: async (_repository, commits, cloud) => {
      cloud.setEnvironments(PROJECT, [
        ...stagingThenProduction(commits, commits.staging, "env/production"),
        {
          id: "env-qa",
          name: "qa",
          branch: "env/production",
          serving: { number: 3, commit: commits.production },
        },
      ]);
    },
    text: SHARED_BRANCH,
  },
];

describe("Environments page promotion refusals", () => {
  const cloud = withMockCloud();
  let repository: TestRepository;
  let commits: PipelineCommits;

  async function promoteFrom(
    environmentId: string,
  ): Promise<[number, string | undefined]> {
    const response = await postTo(
      "environments",
      `/promote?environment=${environmentId}`,
    );
    const { message } = refusalSchema.parse(await response.json());
    return [response.status, englishText(message)];
  }

  async function untouched(): Promise<[boolean, string | null]> {
    return [
      cloud().requests.includes(PROMOTION_REQUEST),
      await refObject(repository.origin, PRODUCTION_REF),
    ];
  }

  beforeEach(async () => {
    repository = await newRepository();
    commits = await pushPipeline(repository.path);
    await signIn(cloud());
    await postRoute("/project", { projectId: PROJECT });
    cloud().setEnvironments(
      PROJECT,
      stagingThenProduction(commits, commits.staging, "env/production"),
    );
  });

  for (const refusal of REFUSALS) {
    it(`refuses ${refusal.request} in words, and moves nothing`, async () => {
      await refusal.arrange(repository, commits, cloud());

      const refused = await promoteFrom("env-staging");

      assert.deepEqual(
        [...refused, ...(await untouched())],
        [409, refusal.text, false, commits.production],
      );
    });
  }

  it("refuses a promotion while a publish runs, and moves nothing", async () => {
    await writeFiles(repository.path, { "pages/quotes.ts": "quotes\n" });
    const gate = heldBy(repository);
    await installHook(repository, "pre-commit", gate.wait);
    const publish = await requestPublish({
      ...PUBLISH_REQUEST,
      environment: "staging",
    });

    const refused = await promoteFrom("env-staging");
    await gate.open();
    await waitForJob();

    assert.deepEqual(
      [publish.status, ...refused, ...(await untouched())],
      [
        202,
        409,
        "A publish is running. Wait for it to finish, then promote again.",
        false,
        commits.production,
      ],
    );
  });

  it("refuses when origin's env/production moves between its read and the push, and asks AntelopeJS Cloud nothing", async () => {
    await beforeOriginAnswers(
      repository,
      "receive-pack",
      `git --git-dir="${repository.origin}" update-ref ${PRODUCTION_REF} ${commits.preview}`,
    );

    const refused = await promoteFrom("env-staging");

    assert.deepEqual(
      [...refused, ...(await untouched())],
      [409, PUSH_REFUSED, false, commits.preview],
    );
  });

  it("refuses to promote Preview to a Staging that tracks env/production, and leaves Production's branch where it is", async () => {
    cloud().setEnvironments(PROJECT, [
      {
        id: "env-preview",
        name: "preview",
        branch: "env/preview",
        serving: { number: 6, commit: commits.preview },
      },
      ...stagingThenProduction(commits, commits.staging, "env/production").map(
        (environment) =>
          environment.id === "env-staging"
            ? { ...environment, branch: "env/production" }
            : environment,
      ),
    ]);

    const refused = await promoteFrom("env-preview");

    assert.deepEqual(
      [
        ...refused,
        await refObject(repository.origin, PRODUCTION_REF),
        cloud().requests.some((request) => request.endsWith("/promotion")),
      ],
      [409, ANOTHER_ENVIRONMENT_BRANCH, commits.production, false],
    );
  });
});

describe("Environments page promotion of a version that changed since the owner saw it", () => {
  const cloud = withMockCloud();

  it("refuses to promote a version Staging came to serve after the owner confirmed another, and moves nothing", async () => {
    const repository = await newRepository();
    const commits = await pushPipeline(repository.path);
    await signIn(cloud());
    await postRoute("/project", { projectId: PROJECT });
    cloud().setEnvironments(
      PROJECT,
      stagingThenProduction(commits, commits.staging, "env/production"),
    );
    const [shown] = (await readRoute("environments", "/rows", rowsSchema))
      .results;
    const route = (path: string) =>
      `${path}?environment=env-staging&commit=${commits.staging}`;
    const before = await readRoute(
      "environments",
      route("/promote-dialog"),
      dialogSchema,
    );
    cloud().setEnvironments(
      PROJECT,
      stagingThenProduction(commits, commits.preview, "env/production"),
    );

    const after = await readRoute(
      "environments",
      route("/promote-dialog"),
      dialogSchema,
    );
    const response = await postTo("environments", route("/promote"));
    const { message } = refusalSchema.parse(await response.json());

    assert.deepEqual(
      [before, after],
      [
        { title: "Promote #5 to Production?" },
        { title: "Staging serves another version now", blocked: true },
      ],
    );
    assert.deepEqual(
      [
        response.status,
        englishText(message),
        await refObject(repository.origin, PRODUCTION_REF),
      ],
      [
        409,
        "This environment serves another version than the one you confirmed. Check the version it serves now, then promote it.",
        commits.production,
      ],
    );
    assert.equal(shown.servedCommit, commits.staging);
  });
});
