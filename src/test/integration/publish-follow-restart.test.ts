import assert from "node:assert/strict";
import { z } from "zod";
import { eventually, withMockCloud } from "../helpers/connection";
import {
  connectProject,
  deploymentsPath,
  readAs,
  readRows,
} from "../helpers/deployments";
import { PUBLISH_REQUEST, publishAndWait } from "../helpers/publishing";
import {
  newRepository,
  type TestRepository,
  writeFiles,
} from "../helpers/repository";

const TIMEOUT_MS = 30_000;
const BUILDING = "dep-preview-5";

const answerSchema = z.object({
  state: z.string(),
  reason: z.string().optional(),
  outcome: z.string().optional(),
});

let repository: TestRepository;

function readSteps(commit: string) {
  return readAs(
    deploymentsPath("/publish-steps", `?environment=preview&commit=${commit}`),
    answerSchema,
  );
}

function progressRequests(requests: readonly string[]): number {
  return requests.filter(
    (request) => request === `GET /api/cloud/deployments/${BUILDING}/progress`,
  ).length;
}

function progressStreams(streams: readonly string[]): number {
  return streams.filter((name) => name === `progress ${BUILDING}`).length;
}

describe("A publish while AntelopeJS Cloud restarts", function () {
  this.timeout(TIMEOUT_MS);
  const cloud = withMockCloud();

  beforeEach(async () => {
    repository = await newRepository();
  });

  it("says AntelopeJS Cloud did not answer, then follows the deployment again once it answers", async () => {
    await connectProject(cloud());
    await writeFiles(repository.path, { "pages/quotes.ts": "quotes\n" });
    const job = await publishAndWait(PUBLISH_REQUEST);
    const commit = job.commit ?? "";
    const id = cloud().deployments.deployCommit({
      environmentId: "env-preview",
      commit,
    });
    cloud().deployments.advance(id, "building");

    cloud().loseAnswers(1);
    const restarting = await readSteps(commit);
    const back = await readSteps(commit);

    assert.deepEqual(
      [restarting.state, restarting.reason],
      ["unavailable", "unreachable"],
    );
    assert.deepEqual([back.state, back.outcome], ["following", "running"]);
  });

  it("opens the progress stream of a running deployment again after the Cloud dropped it and refused the first try", async () => {
    await connectProject(cloud());
    await readRows();
    const opened = await eventually(
      async () => progressStreams(cloud().deployments.openStreams),
      (count) => count === 1,
    );

    cloud().loseAnswers(1);
    cloud().deployments.dropStreams();
    const asked = await eventually(
      async () => progressRequests(cloud().requests),
      (count) => count === 3,
    );
    const reopened = await eventually(
      async () => progressStreams(cloud().deployments.openStreams),
      (count) => count === 1,
    );
    cloud().deployments.advance(BUILDING, "succeeded");
    const ended = await eventually(
      async () => progressStreams(cloud().deployments.openStreams),
      (count) => count === 0,
    );

    assert.deepEqual([opened, asked, reopened, ended], [1, 3, 1, 0]);
  });
});
