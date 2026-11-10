import assert from "node:assert/strict";
import {
  branchTarget,
  environmentTarget,
  pushArguments,
  tagTarget,
} from "../../git/refs";

const ORIGIN_SHA = "4be81a2c9d0e4be81a2c9d0e4be81a2c9d0e4be8";

describe("push targets", () => {
  it("pushes a branch and a tag without force, and an environment only under its lease", () => {
    const args = pushArguments([
      branchTarget("develop"),
      tagTarget("release/v16"),
      environmentTarget("preview", ORIGIN_SHA),
    ]);

    assert.deepEqual(args, [
      "push",
      "--atomic",
      "--porcelain",
      `--force-with-lease=refs/heads/env/preview:${ORIGIN_SHA}`,
      "origin",
      "refs/heads/develop:refs/heads/develop",
      "refs/tags/release/v16:refs/tags/release/v16",
      "refs/heads/env/preview:refs/heads/env/preview",
    ]);
  });

  it("leases an environment branch origin does not hold yet as one that must not exist", () => {
    const args = pushArguments([environmentTarget("preview", null)]);

    assert.equal(args[3], "--force-with-lease=refs/heads/env/preview:");
  });

  for (const name of ["env/preview", "env/staging", ""]) {
    it(`refuses ${JSON.stringify(name)} as a branch to push`, () => {
      assert.throws(() => branchTarget(name));
    });
  }

  for (const name of [
    "v16",
    "release/v0",
    "release/v016",
    "release/16",
    "release/v16-rc",
  ]) {
    it(`refuses ${JSON.stringify(name)} as a version tag`, () => {
      assert.throws(() => tagTarget(name));
    });
  }

  for (const name of ["Preview", "pre view", "-preview", "env/preview"]) {
    it(`refuses ${JSON.stringify(name)} as an environment`, () => {
      assert.throws(() => environmentTarget(name, null));
    });
  }
});
