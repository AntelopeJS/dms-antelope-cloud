import assert from "node:assert/strict";
import { connectProject, withMockCloud } from "../helpers/connection";
import { readChipSummary, readSummary } from "../helpers/publishing";
import {
  commitAll,
  git,
  newRepository,
  type TestRepository,
  writeFiles,
} from "../helpers/repository";
import type { MockCloud, MockEnvironmentInput } from "../mock-cloud";

const PROJECT = "prj-acme-shop";
const TIMEOUT_MS = 30_000;
const LIST = `GET /api/cloud/projects/${PROJECT}/environments`;
const PRODUCTION: MockEnvironmentInput = {
  id: "env-production",
  name: "production",
  branch: "env/production",
};
const STAGING: MockEnvironmentInput = {
  id: "env-staging",
  name: "staging",
  branch: "env/staging",
};

/** What `read` answers, and the requests AntelopeJS Cloud got for it. */
async function requestsOf<T>(
  cloud: MockCloud,
  read: () => Promise<T>,
): Promise<{ value: T; requests: readonly string[] }> {
  const earlier = cloud.requests.length;
  const value = await read();
  return { value, requests: cloud.requests.slice(earlier) };
}

describe("The summary the publish chip polls, without the environments", function () {
  this.timeout(TIMEOUT_MS);

  const cloud = withMockCloud();
  let repository: TestRepository;

  beforeEach(async () => {
    repository = await newRepository();
    await writeFiles(repository.path, { "pages/orders.ts": "orders\n" });
    await connectProject(cloud());
  });

  it("asks AntelopeJS Cloud nothing and names no environment the repository's branches would suggest", async () => {
    await commitAll(repository.path, "Start");
    await git(
      repository.path,
      "push",
      "--quiet",
      "origin",
      "HEAD:refs/heads/env/preview",
    );
    cloud().setEnvironments(PROJECT, [STAGING, PRODUCTION]);
    const full = await readSummary();

    const chip = await requestsOf(cloud(), readChipSummary);

    assert.deepEqual(chip.requests, []);
    assert.deepEqual(chip.value, { ...full, environments: null });
  });

  it("still answers the environments of the project to a read that does not leave them out", async () => {
    cloud().setEnvironments(PROJECT, [STAGING, PRODUCTION]);
    await readChipSummary();

    const { value, requests } = await requestsOf(cloud(), readSummary);

    assert.deepEqual(requests, [LIST]);
    assert.deepEqual(value.environments, [
      { name: "staging", branch: "env/staging", commit: null, version: null },
    ]);
  });

  it("lists the same changes for a project no environment of which builds an env/ branch", async () => {
    cloud().setEnvironments(PROJECT, [{ ...PRODUCTION, branch: null }]);
    const full = await readSummary();

    const chip = await readChipSummary();

    assert.equal(full.refusal?.code, "no_publish_target");
    assert.deepEqual(chip, {
      ...full,
      ready: true,
      refusal: null,
      environments: null,
    });
  });

  it("gives the same refusal for a repository a publish cannot start from", async () => {
    await commitAll(repository.path, "Start");
    await git(repository.path, "checkout", "--quiet", "--detach");
    const full = await readSummary();

    const chip = await readChipSummary();

    assert.equal(full.refusal?.code, "detached_head");
    assert.deepEqual(chip, { ...full, environments: null });
  });
});
