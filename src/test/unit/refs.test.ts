import assert from "node:assert/strict";
import {
  commitId,
  environmentName,
  pushArguments,
  releaseNumber,
  releaseTagOf,
  workBranch,
} from "../../git/refs";

const ORIGIN_SHA = "4be81a2c9d0e4be81a2c9d0e4be81a2c9d0e4be8";

describe("push targets", () => {
  it("pushes a branch and a tag without force, and an environment only under its lease", () => {
    const args = pushArguments([
      { kind: "branch", branch: workBranch("develop") },
      { kind: "tag", tag: releaseTagOf(16) },
      {
        kind: "environment",
        environment: environmentName("preview"),
        lease: ORIGIN_SHA,
        commit: null,
      },
    ]);

    assert.deepEqual(args, [
      "push",
      "--atomic",
      "--porcelain",
      "--no-follow-tags",
      `--force-with-lease=refs/heads/env/preview:${ORIGIN_SHA}`,
      "origin",
      "refs/heads/develop:refs/heads/develop",
      "refs/tags/release/v16:refs/tags/release/v16",
      "refs/heads/env/preview:refs/heads/env/preview",
    ]);
  });

  it("leases an environment branch origin does not hold yet as one that must not exist", () => {
    const args = pushArguments([
      {
        kind: "environment",
        environment: environmentName("preview"),
        lease: null,
        commit: null,
      },
    ]);

    assert.equal(args[4], "--force-with-lease=refs/heads/env/preview:");
  });

  it("pushes a commit to an environment branch under its lease, not the local branch of that name", () => {
    const commit = commitId("e907c9490b358dd08710f8a0cc8cf154e59b7614");
    assert.ok(commit);

    const args = pushArguments([
      {
        kind: "environment",
        environment: environmentName("production"),
        lease: ORIGIN_SHA,
        commit,
      },
    ]);

    assert.deepEqual(args.slice(4), [
      `--force-with-lease=refs/heads/env/production:${ORIGIN_SHA}`,
      "origin",
      `${commit}:refs/heads/env/production`,
    ]);
  });

  it("validates work branches, release tags, environment names, and commit ids", () => {
    for (const name of ["env/preview", "", "-main"]) {
      assert.throws(() => workBranch(name));
    }
    for (const number of [0, -1, 1.5]) {
      assert.throws(() => releaseTagOf(number));
    }
    for (const name of [
      "v16",
      "release/v0",
      "release/v016",
      "release/16",
      "release/v16-rc",
    ]) {
      assert.equal(releaseNumber(name), null);
    }
    for (const name of ["Preview", "pre view", "-preview", "env/preview"]) {
      assert.throws(() => environmentName(name));
    }
    for (const raw of ["+e907c94", "main", "", null, undefined]) {
      assert.equal(commitId(raw), undefined);
    }
  });
});
