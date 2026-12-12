import assert from "node:assert/strict";
import {
  apply,
  bannerSchema,
  productionRepository,
  steps,
  withEmptyProduction,
} from "../helpers/managed-production";
import { readRoute } from "../helpers/pages";
import {
  commitAll,
  git,
  tagRelease,
  WORK_BRANCH,
  writeFiles,
} from "../helpers/repository";

const PROMOTION = /^POST .*\/environments\/env-production\/promotion$/;
const NOT_DELIVERED = "cloud.errors.deploy.linked_services_not_deployed";

/** Puts a first version on origin's `env/production`, as the first publish of a project did. */
async function publishedFirstVersion(): Promise<string> {
  const { path } = productionRepository();
  await writeFiles(path, { "version.txt": "v1\n" });
  const commit = await commitAll(path, "Version 1");
  await tagRelease(path, 1);
  await git(
    path,
    "push",
    "--quiet",
    "origin",
    WORK_BRANCH,
    `${commit}:refs/heads/env/production`,
  );
  return commit;
}

describe("First-run setup whose first build AntelopeJS Cloud refuses until the databases it just created are delivered", () => {
  const cloud = withEmptyProduction();

  it("says the databases are still being put in place, never says ready, and has the build started by the next apply", async () => {
    const commit = await publishedFirstVersion();
    cloud().failRequests({
      when: (request) => PROMOTION.test(request),
      status: 409,
      code: NOT_DELIVERED,
    });

    const { warning } = await apply();
    const waiting = await readRoute("setup", "/step", bannerSchema);
    cloud().failRequests(null);
    const { checklist } = await apply();

    assert.match(
      warning ?? "",
      /^Production: AntelopeJS Cloud is still putting its databases in place, so its first build could not start\. Apply the plan again in a minute or two\./,
    );
    assert.doesNotMatch(waiting?.title ?? "", /ready/);
    assert.deepEqual(
      checklist.filter(({ step }) => step === "deploy"),
      [
        {
          step: "deploy",
          name: "production",
          outcome: "started",
          branch: "env/production",
          commit,
          version: "v1",
        },
      ],
    );
    assert.deepEqual(await steps(), [
      "Done",
      "Done",
      "Done",
      "Done",
      "Done",
      "Done",
    ]);
  });
});
