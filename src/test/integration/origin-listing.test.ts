import assert from "node:assert/strict";
import { readRepository } from "../../git/repository";
import {
  commitAll,
  git,
  newRepository,
  tagRelease,
  WORK_BRANCH,
  writeFiles,
} from "../helpers/repository";

const TIMEOUT_MS = 20_000;

describe("Origin listing", function () {
  this.timeout(TIMEOUT_MS);

  it("lists origin's branches and release tags, and no other ref", async () => {
    const repository = await newRepository();
    await writeFiles(repository.path, { "a.txt": "a\n" });
    const head = await commitAll(repository.path, "Start");
    await tagRelease(repository.path, 1);
    await git(repository.path, "tag", "-a", "-m", "Other", "other");
    await git(
      repository.path,
      "push",
      "--quiet",
      "origin",
      WORK_BRANCH,
      `${head}:refs/heads/env/preview`,
      "release/v1",
      "other",
      `${head}:refs/pull/1/head`,
      `${head}:refs/notes/release`,
    );

    const read = await readRepository(repository.path, "fresh");

    const origin = read.kind === "read" ? read.snapshot.origin : null;
    assert.deepEqual(
      origin?.kind === "reachable" ? [...origin.refs.keys()].sort() : origin,
      [
        "refs/heads/develop",
        "refs/heads/env/preview",
        "refs/tags/release/v1",
        "refs/tags/release/v1^{}",
      ],
    );
  });
});
