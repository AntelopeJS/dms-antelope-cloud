import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import {
  PUBLISH_REQUEST,
  publishAndWait,
  readSummary,
  requestPublish,
  waitForJob,
} from "../helpers/publishing";
import {
  git,
  installHook,
  newRepository,
  pushFromAnotherClone,
  refObject,
  type TestRepository,
  writeFiles,
} from "../helpers/repository";

const TIMEOUT_MS = 30_000;
const V2 = { number: 2, tag: "release/v2", name: PUBLISH_REQUEST.versionName };
const RETRY_REQUEST = {
  ...PUBLISH_REQUEST,
  message: "Typed again for the retry",
  versionName: "Not the name of v2",
};

let repository: TestRepository;

/** Publishes v1, then edits the project and publishes v2, whose push fails. */
async function refusePushOfV2(
  failPush: (repository: TestRepository) => Promise<void>,
): Promise<{ head: string; tag: string | null }> {
  repository = await newRepository();
  await writeFiles(repository.path, { "pages/orders.ts": "orders\n" });
  await publishAndWait();
  await failPush(repository);
  await writeFiles(repository.path, { "pages/orders.ts": "orders v2\n" });
  const refused = await publishAndWait();
  assert.equal(refused.failure?.step, "push");
  return {
    head: await git(repository.path, "rev-parse", "HEAD"),
    tag: await refObject(repository.path, "refs/tags/release/v2"),
  };
}

async function takeOriginDown(target: TestRepository): Promise<void> {
  await installHook(
    target,
    "pre-push",
    'echo "origin is down for maintenance" >&2\nexit 1',
  );
}

async function bringOriginBack(target: TestRepository): Promise<void> {
  await rm(join(target.path, ".git", "hooks", "pre-push"));
}

describe("A refused push", function () {
  this.timeout(TIMEOUT_MS);

  it("lists the refused version's files as unpublished and names that version pending", async () => {
    await refusePushOfV2(pushFromAnotherClone);

    const summary = await readSummary();

    assert.deepEqual(summary.files, [
      { kind: "modified", path: "pages/orders.ts", additions: 1, deletions: 1 },
    ]);
    assert.deepEqual(summary.since, { ...V2, number: 1, tag: "release/v1" });
    assert.deepEqual(summary.pending, V2);
    assert.deepEqual(summary.nextVersion, { number: 2, tag: "release/v2" });
    assert.equal(summary.refusal, null);
    assert.equal(summary.ready, true);
  });

  it("says why in plain words when origin's work branch has commits the copy lacks, and keeps git's output in the log", async () => {
    await refusePushOfV2(pushFromAnotherClone);

    const { job } = await readSummary();

    assert.equal(
      job?.failure?.message,
      "origin has commits on develop that this copy does not have. Pull them, then publish again.",
    );
    assert.match(
      job?.steps.find(({ id }) => id === "push")?.log ?? "",
      /refs\/heads\/develop\t\[rejected\] \(fetch first\)/u,
    );
  });

  it("names the step and git's first error line when the push fails for another reason", async () => {
    await refusePushOfV2(takeOriginDown);

    const { job } = await readSummary();

    assert.equal(
      job?.failure?.message,
      "The push failed: origin is down for maintenance",
    );
  });
});

describe("Publishing again after a refused push", function () {
  this.timeout(TIMEOUT_MS);

  it("pushes the refused version again from a clean copy, without a new commit or tag", async () => {
    const refused = await refusePushOfV2(takeOriginDown);
    await bringOriginBack(repository);

    const job = await publishAndWait(RETRY_REQUEST);

    assert.equal(job.status, "succeeded");
    assert.deepEqual(job.version, V2);
    assert.deepEqual(
      job.steps.map(({ id, state, detail }) => [id, state, detail]),
      [
        ["commit", "skipped", "nothing to commit"],
        ["tag", "skipped", "release/v2 already made"],
        ["move", "done", `to ${refused.head.slice(0, 7)}`],
        ["push", "done", "tag + 2 branches"],
      ],
    );
    assert.equal(await git(repository.path, "rev-parse", "HEAD"), refused.head);
    assert.equal(
      await refObject(repository.path, "refs/tags/release/v2"),
      refused.tag,
    );
    assert.equal(await git(repository.path, "tag", "--list", "release/v3"), "");
    assert.deepEqual(
      await Promise.all(
        [
          "refs/tags/release/v2",
          "refs/heads/develop",
          "refs/heads/env/preview",
        ].map((ref) => refObject(repository.origin, ref)),
      ),
      [refused.tag, refused.head, refused.head],
    );
    assert.equal((await readSummary()).pending, null);
  });

  for (const [label, body] of [
    ["no commit message", { environment: "preview" }],
    ["an empty commit message", { message: "", environment: "preview" }],
  ] as const) {
    it(`pushes the refused version again from a request with ${label}`, async () => {
      await refusePushOfV2(takeOriginDown);
      await bringOriginBack(repository);

      const job = await publishAndWait(body);

      assert.equal(job.status, "succeeded");
      assert.deepEqual(job.version, V2);
    });
  }

  it("publishes a pulled HEAD as a new version and leaves the refused tag as it was", async () => {
    const refused = await refusePushOfV2(pushFromAnotherClone);
    await git(
      repository.path,
      "pull",
      "--quiet",
      "--no-rebase",
      "--no-edit",
      "origin",
      "develop",
    );
    const head = await git(repository.path, "rev-parse", "HEAD");

    const pulled = await readSummary();
    const job = await publishAndWait(RETRY_REQUEST);
    const after = await readSummary();

    assert.deepEqual(pulled.pending, V2);
    assert.deepEqual(pulled.nextVersion, { number: 3, tag: "release/v3" });
    assert.equal(job.status, "succeeded");
    assert.deepEqual(job.version, {
      number: 3,
      tag: "release/v3",
      name: RETRY_REQUEST.versionName,
    });
    assert.deepEqual(
      job.steps.map(({ state }) => state),
      ["skipped", "done", "done", "done"],
    );
    assert.equal(
      await git(repository.origin, "rev-parse", "release/v3^{commit}"),
      head,
    );
    assert.equal(
      await refObject(repository.origin, "refs/heads/env/preview"),
      head,
    );
    assert.equal(
      await refObject(repository.path, "refs/tags/release/v2"),
      refused.tag,
    );
    assert.equal(
      await refObject(repository.origin, "refs/tags/release/v2"),
      null,
    );
    assert.deepEqual(after.since, {
      number: 3,
      tag: "release/v3",
      name: RETRY_REQUEST.versionName,
    });
    assert.equal(after.pending, null);
    assert.equal(after.refusal?.code, "nothing_to_publish");
  });

  it("starts a publish while the refused version waits, rather than call it published", async () => {
    await refusePushOfV2(pushFromAnotherClone);

    const answer = await requestPublish(RETRY_REQUEST);
    await waitForJob();

    assert.equal(answer.refusal, null);
    assert.equal(answer.status, 202);
  });
});
