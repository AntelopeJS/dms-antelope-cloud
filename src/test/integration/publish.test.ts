import assert from "node:assert/strict";
import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { callApi, memberToken } from "../helpers/api";
import {
  PUBLISH_PATH,
  PUBLISH_REQUEST,
  publishAndWait,
  readSummary,
  requestPublish,
  stepStates,
  waitForJob,
} from "../helpers/publishing";
import {
  cloneOrigin,
  commitAll,
  git,
  heldBy,
  installHook,
  newRepository,
  pushFromAnotherClone,
  refObject,
  tagRelease,
  type TestRepository,
  WORK_BRANCH,
  writeFiles,
} from "../helpers/repository";

const TIMEOUT_MS = 30_000;
const OWNER = "Test Owner <owner@test.local>";
const PUSHED_REFS = [
  "refs/heads/develop",
  "refs/tags/release/v1",
  "refs/heads/env/preview",
];

let repository: TestRepository;

async function newProject(): Promise<void> {
  repository = await newRepository();
  await writeFiles(repository.path, { "pages/orders.ts": "orders\n" });
}

describe("Publish", function () {
  this.timeout(TIMEOUT_MS);

  beforeEach(newProject);

  it("commits the working copy, tags it, moves the environment and pushes all three to origin", async () => {
    await writeFiles(repository.path, { "pages/quotes.ts": "quotes\n" });

    const started = await requestPublish(PUBLISH_REQUEST);
    const job = await waitForJob();

    assert.equal(started.status, 202);
    assert.equal(started.job?.status, "running");
    assert.deepEqual(
      job.steps.map(({ title, state }) => [title, state]),
      [
        ["Commit 2 files", "done"],
        ["Tag release/v1", "done"],
        ["Move env/preview", "done"],
        ["Push to origin", "done"],
      ],
    );
    assert.equal(job.status, "succeeded");
    assert.deepEqual(job.version, {
      number: 1,
      tag: "release/v1",
      name: "v2.16 · Quote requests",
    });
    const commit = await git(repository.path, "rev-parse", "HEAD");
    assert.equal(
      await git(
        repository.path,
        "log",
        "-1",
        "--format=%s|%an <%ae>|%cn <%ce>",
      ),
      `Add quote request detail page|${OWNER}|${OWNER}`,
    );
    assert.equal(await git(repository.path, "status", "--porcelain"), "");
    assert.equal(
      await git(repository.path, "cat-file", "-t", "release/v1"),
      "tag",
    );
    assert.equal(
      await git(
        repository.path,
        "for-each-ref",
        "--format=%(*objectname)|%(taggername) %(taggeremail)|%(contents)",
        "refs/tags/release/v1",
      ),
      `${commit}|${OWNER}|v2.16 · Quote requests\n\nSales reps review quotes.\n\n# Kept as written`,
    );
    const tagObject = await refObject(repository.path, "refs/tags/release/v1");
    assert.deepEqual(
      await Promise.all(
        PUSHED_REFS.map((ref) => refObject(repository.origin, ref)),
      ),
      [commit, tagObject, commit],
    );
  });

  it("tags HEAD as it is when the working copy has nothing to commit", async () => {
    const head = await commitAll(repository.path, "Start");

    const job = await publishAndWait();

    assert.deepEqual(
      [job.steps[0]?.state, job.steps[0]?.detail],
      ["skipped", "nothing to commit"],
    );
    assert.equal(await git(repository.path, "rev-parse", "HEAD"), head);
    assert.equal(
      await git(repository.path, "rev-parse", "release/v1^{commit}"),
      head,
    );
    assert.equal(
      await refObject(repository.origin, "refs/heads/env/preview"),
      head,
    );
  });

  it("pushes the branch HEAD is on when a tag has the same name", async () => {
    await commitAll(repository.path, "Start");
    await git(repository.path, "tag", WORK_BRANCH);
    await writeFiles(repository.path, { "pages/orders.ts": "orders v2\n" });

    const summary = await readSummary();
    const job = await publishAndWait();

    assert.equal(summary.branch, WORK_BRANCH);
    assert.equal(job.status, "succeeded");
    assert.equal(
      await refObject(repository.origin, `refs/heads/${WORK_BRANCH}`),
      await git(repository.path, "rev-parse", "HEAD"),
    );
  });

  it("numbers the version past a release tag only origin holds", async () => {
    await commitAll(repository.path, "Start");
    await git(repository.path, "push", "--quiet", "origin", "develop");
    const other = await cloneOrigin(repository);
    await tagRelease(other, 4);
    await git(other, "push", "--quiet", "origin", "release/v4");
    await writeFiles(repository.path, { "pages/orders.ts": "orders v5\n" });

    const summary = await readSummary();
    const job = await publishAndWait();

    assert.deepEqual(summary.nextVersion, { number: 5, tag: "release/v5" });
    assert.equal(job.version.tag, "release/v5");
    assert.equal(
      await git(repository.origin, "cat-file", "-t", "release/v5"),
      "tag",
    );
  });
});

describe("Origin's refs", function () {
  this.timeout(TIMEOUT_MS);

  beforeEach(newProject);

  it("are read afresh before and after a publish, while the pages reuse what origin listed", async () => {
    await commitAll(repository.path, "Start");
    await git(repository.path, "push", "--quiet", "origin", "develop");
    const before = await readSummary();
    const other = await cloneOrigin(repository);
    await tagRelease(other, 1);
    await git(other, "push", "--quiet", "origin", "release/v1");
    await writeFiles(repository.path, { "pages/orders.ts": "orders v2\n" });

    const reused = await readSummary();
    const job = await publishAndWait();
    const after = await readSummary();

    assert.deepEqual(
      [before.nextVersion.tag, reused.nextVersion.tag],
      ["release/v1", "release/v1"],
    );
    assert.equal(job.status, "succeeded");
    assert.equal(job.version.tag, "release/v2");
    assert.deepEqual(after.since, job.version);
    assert.equal(after.pending, null);
  });
});

describe("Publish against an origin that moved", function () {
  this.timeout(TIMEOUT_MS);

  beforeEach(newProject);

  it("fails the push when origin's branch is ahead, pushes nothing, and keeps the commit and tag locally", async () => {
    await commitAll(repository.path, "Start");
    await git(repository.path, "push", "--quiet", "origin", "develop");
    const other = await cloneOrigin(repository);
    await writeFiles(other, { "elsewhere.txt": "x\n" });
    const ahead = await commitAll(other, "Pushed from another machine");
    await git(other, "push", "--quiet", "origin", "develop");
    await writeFiles(repository.path, { "pages/orders.ts": "orders v1\n" });

    const job = await publishAndWait();

    assert.equal(job.status, "failed");
    assert.deepEqual(stepStates(job), {
      commit: "done",
      tag: "done",
      move: "done",
      push: "failed",
    });
    assert.equal(job.failure?.step, "push");
    assert.deepEqual(
      job.failure?.origin,
      PUSHED_REFS.map((ref) => ({ ref, reached: false })),
    );
    assert.equal(
      await refObject(repository.origin, "refs/heads/develop"),
      ahead,
    );
    assert.equal(
      await refObject(repository.origin, "refs/tags/release/v1"),
      null,
    );
    assert.equal(
      await git(repository.path, "log", "-1", "--format=%s", "release/v1"),
      "Add quote request detail page",
    );
  });

  it("never replaces a release tag that appears locally while the publish runs", async () => {
    const start = await commitAll(repository.path, "Start");
    await installHook(repository, "pre-commit", `git tag release/v1 ${start}`);
    await writeFiles(repository.path, { "pages/orders.ts": "orders v1\n" });

    const job = await publishAndWait();

    assert.equal(job.failure?.step, "tag");
    assert.equal(
      job.failure?.message,
      "The tag failed: tag 'release/v1' already exists",
    );
    assert.equal(await git(repository.path, "rev-parse", "release/v1"), start);
    assert.equal(
      await refObject(repository.origin, "refs/tags/release/v1"),
      null,
    );
    assert.equal(
      await refObject(repository.origin, "refs/heads/env/preview"),
      null,
    );
  });

  it("never replaces a release tag that appears on origin while the publish runs", async () => {
    const start = await commitAll(repository.path, "Start");
    await installHook(
      repository,
      "pre-commit",
      `git push --quiet origin ${start}:refs/tags/release/v1`,
    );
    await writeFiles(repository.path, { "pages/orders.ts": "orders v1\n" });

    const job = await publishAndWait();

    assert.equal(job.failure?.step, "tag");
    assert.match(job.failure?.message ?? "", /already exists on origin/u);
    assert.equal(
      await refObject(repository.origin, "refs/tags/release/v1"),
      start,
    );
    assert.equal(
      await refObject(repository.path, "refs/tags/release/v1"),
      null,
    );
  });
});

describe("Publish after a pull that stopped on a conflict", function () {
  this.timeout(TIMEOUT_MS);

  beforeEach(newProject);

  it("commits the merge the user resolved by keeping every file as it was, and pushes it as a new version", async () => {
    await publishAndWait();
    await pushFromAnotherClone(repository);
    await writeFiles(repository.path, { "elsewhere.txt": "ours\n" });
    const refused = await publishAndWait();
    await assert.rejects(
      git(repository.path, "pull", "--no-rebase", "origin", WORK_BRANCH),
    );
    await writeFiles(repository.path, { "elsewhere.txt": "ours\n" });
    await git(repository.path, "add", "elsewhere.txt");

    const summary = await readSummary();
    const job = await publishAndWait();

    assert.equal(refused.failure?.step, "push");
    assert.equal(summary.nextVersion.tag, "release/v3");
    assert.deepEqual(
      [job.status, job.version.tag, job.steps[0]?.title],
      ["succeeded", "release/v3", "Commit the merge"],
    );
    const parents = await git(
      repository.origin,
      "log",
      "-1",
      "--format=%P",
      WORK_BRANCH,
    );
    assert.equal(parents.split(" ").length, 2);
  });
});

describe("Publish whose push lands while origin goes away", function () {
  this.timeout(TIMEOUT_MS);

  beforeEach(newProject);

  it("does not claim that no ref reached origin", async () => {
    const { origin } = repository;
    const hook = join(origin, "hooks", "reference-transaction");
    await writeFile(
      hook,
      `#!/bin/sh
[ "$1" = committed ] || exit 0
cat >/dev/null
git show-ref --verify --quiet refs/heads/env/preview || exit 0
mv "${origin}" "${origin}.away"
kill -9 $PPID
`,
    );
    await chmod(hook, 0o755);

    const job = await publishAndWait();

    assert.deepEqual([job.failure?.step, job.failure?.origin], ["push", []]);
    assert.equal(
      await refObject(`${origin}.away`, "refs/heads/env/preview"),
      await git(repository.path, "rev-parse", "HEAD"),
    );
  });
});

describe("Publish of an environment branch that origin moved", function () {
  this.timeout(TIMEOUT_MS);

  beforeEach(newProject);

  it("moves an environment branch that origin moved to another commit, as origin held it when the publish began", async () => {
    await commitAll(repository.path, "Start");
    await git(repository.path, "push", "--quiet", "origin", "develop");
    const other = await cloneOrigin(repository);
    await git(other, "checkout", "--quiet", "-b", "hotfix");
    await writeFiles(other, { "hotfix.txt": "x\n" });
    const hotfix = await commitAll(other, "Hotfix straight on preview");
    await git(other, "push", "--quiet", "origin", "hotfix:env/preview");

    const job = await publishAndWait();

    const head = await git(repository.path, "rev-parse", "HEAD");
    assert.equal(job.status, "succeeded");
    assert.notEqual(head, hotfix);
    assert.equal(
      await refObject(repository.origin, "refs/heads/env/preview"),
      head,
    );
  });

  it("refuses to move an environment branch that origin moved after the publish began", async () => {
    await commitAll(repository.path, "Start");
    await git(repository.path, "push", "--quiet", "origin", "develop");
    const other = await cloneOrigin(repository);
    await writeFiles(other, { "hotfix.txt": "x\n" });
    const hotfix = await commitAll(other, "Hotfix");
    await git(other, "push", "--quiet", "origin", "HEAD:refs/heads/hotfix");
    await installHook(
      repository,
      "pre-commit",
      `git push --quiet origin ${hotfix}:refs/heads/env/preview`,
    );
    await git(repository.path, "fetch", "--quiet", "origin", "hotfix");
    await writeFiles(repository.path, { "pages/orders.ts": "orders v1\n" });

    const job = await publishAndWait();

    assert.equal(job.failure?.step, "push");
    assert.equal(
      job.failure?.message,
      "The push failed: refs/heads/env/preview [rejected] (stale info)",
    );
    assert.deepEqual(
      job.failure?.origin,
      PUSHED_REFS.map((ref) => ({ ref, reached: false })),
    );
    assert.equal(
      await refObject(repository.origin, "refs/heads/env/preview"),
      hotfix,
    );
  });
});

describe("Publish requests", function () {
  this.timeout(TIMEOUT_MS);

  beforeEach(newProject);

  it("refuses a second publish while one runs", async () => {
    const gate = heldBy(repository);
    await installHook(repository, "pre-commit", gate.wait);

    const first = await requestPublish(PUBLISH_REQUEST);
    const second = await requestPublish(PUBLISH_REQUEST);
    const summary = await readSummary();
    await gate.open();
    const job = await waitForJob();

    assert.equal(first.status, 202);
    assert.equal(second.status, 409);
    assert.equal(second.refusal?.code, "publish_running");
    assert.equal(summary.refusal?.code, "publish_running");
    assert.equal(job.status, "succeeded");
    assert.equal(await git(repository.path, "tag", "--list"), "release/v1");
  });

  for (const [field, body] of [
    ["message", { ...PUBLISH_REQUEST, message: "   " }],
    ["environment", { ...PUBLISH_REQUEST, environment: "production" }],
    ["environment", { ...PUBLISH_REQUEST, environment: "Pre view" }],
    ["versionName", { ...PUBLISH_REQUEST, versionName: "two\nlines" }],
    ["message", { ...PUBLISH_REQUEST, message: "a\0b" }],
    ["versionName", { ...PUBLISH_REQUEST, versionName: "a\0b" }],
    ["releaseNotes", { ...PUBLISH_REQUEST, releaseNotes: "a\0b" }],
  ] as const) {
    it(`refuses a request whose ${field} is ${JSON.stringify(body[field])}, writing nothing`, async () => {
      const answer = await requestPublish(body);

      assert.equal(answer.status, 400);
      assert.equal(answer.refusal?.code, "invalid_input");
      assert.equal(answer.refusal?.field, field);
      assert.equal(await git(repository.path, "tag", "--list"), "");
    });
  }

  it("refuses a request without a commit message when it makes a new version, writing nothing", async () => {
    const answer = await requestPublish({
      versionName: PUBLISH_REQUEST.versionName,
      environment: PUBLISH_REQUEST.environment,
    });

    assert.equal(answer.status, 400);
    assert.equal(answer.refusal?.code, "invalid_input");
    assert.equal(answer.refusal?.field, "message");
    assert.equal(await git(repository.path, "tag", "--list"), "");
    assert.equal(
      await git(repository.path, "rev-parse", "--verify", "--quiet", "HEAD")
        .then(() => "commit")
        .catch(() => "none"),
      "none",
    );
  });

  it("answers neither an anonymous caller nor a member, and publishes nothing", async () => {
    const statuses = [
      (await callApi(PUBLISH_PATH, undefined, PUBLISH_REQUEST)).status,
      (await callApi(PUBLISH_PATH, await memberToken(), PUBLISH_REQUEST))
        .status,
    ];

    assert.deepEqual(statuses, [401, 403]);
    assert.equal(await git(repository.path, "tag", "--list"), "");
    assert.equal(
      await refObject(repository.origin, "refs/heads/develop"),
      null,
    );
  });
});
