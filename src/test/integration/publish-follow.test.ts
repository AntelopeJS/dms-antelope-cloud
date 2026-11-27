import assert from "node:assert/strict";
import { z } from "zod";
import { withMockCloud } from "../helpers/connection";
import {
  connectProject,
  deploymentsPath,
  read,
  readAs,
} from "../helpers/deployments";
import { englishText } from "../helpers/locale";
import { PUBLISH_REQUEST, publishAndWait } from "../helpers/publishing";
import {
  git,
  newRepository,
  type TestRepository,
  writeFiles,
} from "../helpers/repository";
import type { MockCloud } from "../mock-cloud";

const TIMEOUT_MS = 30_000;
const BUILD_FAILURE = "pnpm install failed: the lockfile is out of date";

const stepsSchema = z.array(z.object({ id: z.string(), status: z.string() }));

const answerSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("unavailable"),
    reason: z.string(),
    message: z.string(),
  }),
  z.object({ state: z.literal("waiting"), steps: stepsSchema }),
  z.object({
    state: z.literal("following"),
    deploymentId: z.string(),
    deploymentUrl: z.string(),
    steps: stepsSchema,
    outcome: z.string(),
    failure: z
      .object({
        title: z.string(),
        visitors: z.string(),
        buildLogUrl: z.string().nullable(),
      })
      .nullable(),
  }),
]);

type Answer = z.infer<typeof answerSchema>;

function readSteps(environment: string, commit: string): Promise<Answer> {
  return readAs(
    deploymentsPath(
      "/publish-steps",
      `?environment=${environment}&commit=${commit}`,
    ),
    answerSchema,
  );
}

function stepStates(answer: Answer): string[] {
  if (answer.state === "unavailable") return [];
  return answer.steps.map(({ id, status }) => `${id} ${status}`);
}

let repository: TestRepository;

/** Publishes the working copy to Preview and answers the commit the publish pushed. */
async function publishPreview(file: string): Promise<string> {
  await writeFiles(repository.path, { [file]: `${file}\n` });
  const job = await publishAndWait(PUBLISH_REQUEST);
  assert.equal(job.status, "succeeded");
  assert.equal(job.commit, await git(repository.path, "rev-parse", "HEAD"));
  return job.commit ?? "";
}

/** Publishes, has the Cloud deploy the commit and fail it at the build. */
async function failedOnPreview(mock: MockCloud, file: string): Promise<Answer> {
  const commit = await publishPreview(file);
  const id = mock.deployments.deployCommit({
    environmentId: "env-preview",
    commit,
    buildFailure: BUILD_FAILURE,
  });
  mock.deployments.advance(id, "building");
  mock.deployments.advance(id, "failed");
  return readSteps("preview", commit);
}

describe("A publish's Cloud steps it cannot follow", function () {
  this.timeout(TIMEOUT_MS);
  const cloud = withMockCloud();

  it("refuses a request that names no commit with a text the dashboard can show", async () => {
    const { status, body } = await read(
      deploymentsPath("/publish-steps", "?environment=preview"),
    );

    assert.deepEqual(
      [
        status,
        englishText(z.object({ message: z.string() }).parse(body).message),
      ],
      [400, "Name the environment and the commit of the publish."],
    );
  });

  it("says nothing deploys while the DMS is not connected to AntelopeJS Cloud", async () => {
    const answer = await readSteps("preview", "c".repeat(40));

    assert.deepEqual(
      [answer.state, answer.state === "unavailable" ? answer.reason : null],
      ["unavailable", "not_connected"],
    );
  });

  it("says in words that the project this DMS publishes no longer exists on AntelopeJS Cloud, not that the Cloud did not answer", async () => {
    await connectProject(cloud());
    cloud().setProjects([]);

    const answer = await readSteps("preview", "c".repeat(40));

    assert.deepEqual(answer, {
      state: "unavailable",
      reason: "no_project",
      message:
        "The AntelopeJS Cloud project this DMS publishes no longer exists, so nothing deploys this version. Choose another project on the Connection page.",
    });
  });

  it("says in words that no Cloud environment builds the branch of an environment it does not track", async () => {
    await connectProject(cloud());

    const answer = await readSteps("qa", "c".repeat(40));

    assert.deepEqual(answer, {
      state: "unavailable",
      reason: "untracked",
      message:
        "No AntelopeJS Cloud environment builds env/qa, so nothing deploys this version.",
    });
  });
});

describe("A publish's Cloud steps, by environment name", function () {
  this.timeout(TIMEOUT_MS);
  const cloud = withMockCloud();

  beforeEach(async () => {
    repository = await newRepository();
  });

  it("waits for the Cloud to pick the pushed commit up, then follows its deployment through to live", async () => {
    await connectProject(cloud());
    const commit = await publishPreview("pages/quotes.ts");

    const waiting = await readSteps("preview", commit);
    const id = cloud().deployments.deployCommit({
      environmentId: "env-preview",
      commit,
    });
    const queued = await readSteps("preview", commit);
    const seen: string[][] = [];
    for (const status of ["building", "checking", "switching"] as const) {
      cloud().deployments.advance(id, status);
      seen.push(stepStates(await readSteps("preview", commit)));
    }
    cloud().deployments.advance(id, "succeeded");
    const live = await readSteps("preview", commit);

    assert.deepEqual(
      [waiting.state, stepStates(waiting)],
      [
        "waiting",
        ["provision todo", "build todo", "health todo", "switch todo"],
      ],
    );
    assert.deepEqual(stepStates(queued), [
      "provision todo",
      "build todo",
      "health todo",
      "switch todo",
    ]);
    assert.deepEqual(seen, [
      ["provision skipped", "build running", "health todo", "switch todo"],
      ["provision skipped", "build done", "health running", "switch todo"],
      ["provision skipped", "build done", "health done", "switch running"],
    ]);
    assert.deepEqual(live, {
      state: "following",
      deploymentId: id,
      deploymentUrl: `/modules/antelope-cloud/deployment/${id}`,
      steps: [
        { id: "provision", status: "skipped" },
        { id: "build", status: "done" },
        { id: "health", status: "done" },
        { id: "switch", status: "done" },
      ],
      outcome: "live",
      failure: null,
    });
  });

  it("names the failed step and the git version visitors still see when the deployment fails", async () => {
    await connectProject(cloud());
    const first = await publishPreview("pages/quotes.ts");
    const live = cloud().deployments.deployCommit({
      environmentId: "env-preview",
      commit: first,
    });
    cloud().deployments.advance(live, "succeeded");

    const failed = await failedOnPreview(cloud(), "pages/orders.ts");

    assert.equal(failed.state, "following");
    assert.equal(failed.outcome, "failed");
    assert.deepEqual(failed.failure, {
      title: `Failed at the build: ${BUILD_FAILURE}`,
      visitors:
        "Visitors still see v1 on Preview: AntelopeJS Cloud kept it serving.",
      buildLogUrl: `${failed.deploymentUrl}?log=build`,
    });
    assert.deepEqual(stepStates(failed), [
      "provision skipped",
      "build failed",
      "health skipped",
      "switch skipped",
    ]);
  });

  it("names what visitors see by its deployment number when no version of the repository is its commit", async () => {
    await connectProject(cloud());

    const failed = await failedOnPreview(cloud(), "pages/quotes.ts");

    assert.equal(
      failed.state === "following" ? failed.failure?.visitors : null,
      "Visitors still see #4 on Preview: AntelopeJS Cloud kept it serving.",
    );
  });

  it("says visitors get no site yet when the environment served nothing before", async () => {
    await connectProject(cloud());
    cloud().deployments.set([]);
    const commit = await publishPreview("pages/quotes.ts");
    const id = cloud().deployments.deployCommit({
      environmentId: "env-preview",
      commit,
    });
    cloud().deployments.advance(id, "building");
    cloud().deployments.advance(id, "checking");
    cloud().deployments.advance(id, "failed");

    const failed = await readSteps("preview", commit);

    assert.deepEqual(failed.state === "following" ? failed.failure : null, {
      title: "Failed at the health check",
      visitors: "Visitors get no site on Preview yet.",
      buildLogUrl: null,
    });
  });
});
