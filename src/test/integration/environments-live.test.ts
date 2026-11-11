import assert from "node:assert/strict";
import { z } from "zod";
import { withMockCloud } from "../helpers/connection";
import {
  connectProject,
  deploymentsPath,
  readAs,
} from "../helpers/deployments";
import { PUBLISH_REQUEST, publishAndWait } from "../helpers/publishing";
import { newRepository, writeFiles } from "../helpers/repository";

const TIMEOUT_MS = 30_000;

const answerSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("unavailable"), message: z.string() }),
  z.object({
    state: z.literal("ok"),
    environments: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        label: z.string(),
        version: z.string().nullable(),
        state: z.string(),
        url: z.string().nullable(),
        logsUrl: z.string(),
      }),
    ),
  }),
]);

function readLive() {
  return readAs(deploymentsPath("/environments"), answerSchema);
}

describe("What's live", function () {
  this.timeout(TIMEOUT_MS);
  const cloud = withMockCloud();

  it("says in words that it needs a connected project", async () => {
    const answer = await readLive();

    assert.deepEqual(answer, {
      state: "unavailable",
      message:
        "Connect this DMS to an AntelopeJS Cloud project to see what each environment serves.",
    });
  });

  it("says in words that the project this DMS publishes no longer exists on AntelopeJS Cloud, not that the Cloud did not answer", async () => {
    await connectProject(cloud());
    cloud().setProjects([]);

    const answer = await readLive();

    assert.deepEqual(answer, {
      state: "unavailable",
      message:
        "The AntelopeJS Cloud project this DMS publishes no longer exists. Choose another project on the Connection page.",
    });
  });

  it("lists each environment with what it serves by deployment number, its state, its address and its logs", async () => {
    await connectProject(cloud());

    const answer = await readLive();

    assert.deepEqual(answer, {
      state: "ok",
      environments: [
        {
          id: "env-preview",
          name: "preview",
          label: "Preview",
          version: "#4",
          state: "building",
          url: "https://preview.acme-shop.example.test",
          logsUrl: "/modules/antelope-cloud/logs?environment=env-preview",
        },
        {
          id: "env-production",
          name: "production",
          label: "Production",
          version: "#3",
          state: "live",
          url: "https://production.acme-shop.example.test",
          logsUrl: "/modules/antelope-cloud/logs?environment=env-production",
        },
      ],
    });
  });

  it("names what an environment serves by its git version once a published version is its commit, and says when it sleeps or serves nothing", async () => {
    await connectProject(cloud());
    const repository = await newRepository();
    await writeFiles(repository.path, { "pages/quotes.ts": "quotes\n" });
    const job = await publishAndWait(PUBLISH_REQUEST);
    cloud().deployments.set([]);
    const id = cloud().deployments.deployCommit({
      environmentId: "env-preview",
      commit: job.commit ?? "",
    });
    cloud().deployments.advance(id, "succeeded");
    cloud().deployments.setSleeping("svc-preview-web", true);
    const broken = cloud().deployments.deployCommit({
      environmentId: "env-production",
      commit: "b".repeat(40),
      buildFailure: "pnpm install failed: the lockfile is out of date",
    });
    cloud().deployments.advance(broken, "building");
    cloud().deployments.advance(broken, "failed");

    const answer = await readLive();

    assert.deepEqual(
      answer.state === "ok"
        ? answer.environments.map(({ name, version, state }) => [
            name,
            version,
            state,
          ])
        : [],
      [
        ["preview", "v1", "sleeping"],
        ["production", null, "failed"],
      ],
    );
  });
});
