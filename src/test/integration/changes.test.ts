import assert from "node:assert/strict";
import { chmod, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  PUBLISH_REQUEST,
  publishAndWait,
  readSummary,
  requestPublish,
} from "../helpers/publishing";
import {
  commitAll,
  emptyProject,
  git,
  newRepository,
  removeFile,
  tagRelease,
  type TestRepository,
  writeFiles,
} from "../helpers/repository";

const BINARY = Uint8Array.from([0, 1, 2, 3, 0, 255]);

/** What a refused publish must leave as it was: HEAD, the tags, the index and the working copy. */
async function repositoryState(path: string): Promise<string[]> {
  return Promise.all([
    git(path, "rev-parse", "HEAD"),
    git(path, "tag", "--list"),
    git(path, "ls-files", "--stage"),
    git(path, "status", "--porcelain"),
  ]);
}

/** Merges a branch that changed `a.txt` as the work branch did, which leaves the merge stopped on that file. */
async function stopOnConflict(path: string): Promise<void> {
  await writeFiles(path, { "a.txt": "a\n" });
  await commitAll(path, "Start");
  await git(path, "checkout", "--quiet", "-b", "side");
  await writeFiles(path, { "a.txt": "side\n" });
  await commitAll(path, "Side");
  await git(path, "checkout", "--quiet", "develop");
  await writeFiles(path, { "a.txt": "develop\n" });
  await commitAll(path, "Develop");
  await assert.rejects(git(path, "merge", "--quiet", "side"));
}

const TIMEOUT_MS = 20_000;

describe("Unpublished changes", function () {
  this.timeout(TIMEOUT_MS);

  let repository: TestRepository;

  beforeEach(async () => {
    repository = await newRepository();
  });

  it("lists the working copy against the latest version origin holds: added, modified, deleted and untracked files, with line counts and none for a binary file", async () => {
    await writeFiles(repository.path, {
      ".gitignore": "secrets.env\n",
      "pages/orders.ts": "one\ntwo\n",
      "pages/legacy.ts": "a\nb\nc\n",
      "logo.png": BINARY,
    });
    await commitAll(repository.path, "Start the shop");
    await tagRelease(repository.path, 1);
    await git(
      repository.path,
      "push",
      "--quiet",
      "origin",
      "develop",
      "release/v1",
    );
    await writeFiles(repository.path, { "pages/orders.ts": "one\n2\nthree\n" });
    await commitAll(repository.path, "Change orders after v1");
    await removeFile(repository.path, "pages/legacy.ts");
    await writeFiles(repository.path, {
      "pages/quotes.ts": "q1\nq2\n",
      "logo.png": Uint8Array.from([...BINARY, 7]),
      "secrets.env": "TOKEN=1\n",
    });

    const summary = await readSummary();

    assert.deepEqual(summary.files, [
      { kind: "modified", path: "logo.png", additions: null, deletions: null },
      { kind: "deleted", path: "pages/legacy.ts", additions: 0, deletions: 3 },
      { kind: "modified", path: "pages/orders.ts", additions: 2, deletions: 1 },
      { kind: "added", path: "pages/quotes.ts", additions: 2, deletions: 0 },
    ]);
    assert.deepEqual(summary.totals, { files: 4, additions: 4, deletions: 4 });
    assert.deepEqual(summary.since, {
      number: 1,
      tag: "release/v1",
      name: "Version 1",
    });
    assert.equal(summary.pending, null);
    assert.equal(summary.branch, "develop");
    assert.deepEqual(summary.nextVersion, { number: 2, tag: "release/v2" });
    assert.equal(summary.ready, true);
  });

  it("leaves the user's index and untracked files as they were", async () => {
    await writeFiles(repository.path, { "a.txt": "a\n" });
    await commitAll(repository.path, "Start");
    await writeFiles(repository.path, { "a.txt": "b\n", "new.txt": "n\n" });
    const before = await git(repository.path, "status", "--porcelain");

    await readSummary();

    assert.equal(await git(repository.path, "status", "--porcelain"), before);
    assert.equal(before, " M a.txt\n?? new.txt");
  });

  it("reads the working copy of a merge that stopped on a conflict", async () => {
    await stopOnConflict(repository.path);

    const summary = await readSummary();

    assert.deepEqual(
      summary.files.map(({ kind, path }) => [kind, path]),
      [["added", "a.txt"]],
    );
  });

  it("offers Preview, not created yet, as the only environment of a repository without one", async () => {
    await writeFiles(repository.path, { "a.txt": "a\n" });

    const summary = await readSummary();

    assert.deepEqual(summary.environments, [
      { name: "preview", branch: "env/preview", commit: null, version: null },
    ]);
    assert.equal(summary.since, null);
    assert.deepEqual(summary.nextVersion, { number: 1, tag: "release/v1" });
  });

  it("offers every environment branch but production, with the version each one holds", async () => {
    await writeFiles(repository.path, { "a.txt": "a\n" });
    const first = await commitAll(repository.path, "Start");
    await tagRelease(repository.path, 1);
    await git(repository.path, "branch", "env/staging", first);
    await git(repository.path, "branch", "env/production", first);
    await git(
      repository.path,
      "push",
      "--quiet",
      "origin",
      "env/staging",
      "release/v1",
    );

    const summary = await readSummary();

    assert.deepEqual(summary.environments, [
      { name: "staging", branch: "env/staging", commit: first, version: 1 },
    ]);
  });

  it("names no version for an environment whose commit only a release origin lacks has tagged", async () => {
    await writeFiles(repository.path, { "a.txt": "a\n" });
    const first = await commitAll(repository.path, "Start");
    await tagRelease(repository.path, 1);
    await git(repository.path, "branch", "env/staging", first);
    await git(repository.path, "push", "--quiet", "origin", "env/staging");

    const summary = await readSummary();

    assert.deepEqual(summary.environments, [
      { name: "staging", branch: "env/staging", commit: first, version: null },
    ]);
  });
});

describe("Unpublished changes staged by the user", function () {
  this.timeout(TIMEOUT_MS);

  it("lists what a publish commits of an ignored file: its removal from git, or its forced addition", async () => {
    const repository = await newRepository();
    await writeFiles(repository.path, {
      ".gitignore": "*.env\n",
      "old.env": "TOKEN=1\n",
    });
    await git(repository.path, "add", "--force", "old.env");
    await publishAndWait();
    await git(repository.path, "rm", "--quiet", "--cached", "old.env");
    await writeFiles(repository.path, { "new.env": "TOKEN=2\n" });
    await git(repository.path, "add", "--force", "new.env");

    const { files, ready } = await readSummary();
    const job = await publishAndWait();

    assert.equal(ready, true);
    assert.deepEqual(
      files.map(({ kind, path }) => [kind, path]),
      [
        ["added", "new.env"],
        ["deleted", "old.env"],
      ],
    );
    assert.equal(job.steps[0]?.title, "Commit 2 files");
    assert.equal(
      await git(
        repository.path,
        "show",
        "--format=",
        "--name-status",
        "--no-renames",
        "HEAD",
      ),
      "A\tnew.env\nD\told.env",
    );
  });
});

describe("Publish of a stopped merge", function () {
  this.timeout(TIMEOUT_MS);

  it("is refused while a file is in conflict, writing nothing", async () => {
    const { path } = await newRepository();
    await stopOnConflict(path);
    const before = await repositoryState(path);

    const summary = await readSummary();
    const answer = await requestPublish(PUBLISH_REQUEST);

    assert.deepEqual(
      [summary.ready, summary.refusal?.code, answer.status],
      [false, "unresolved_conflicts", 409],
    );
    assert.equal(answer.refusal?.code, "unresolved_conflicts");
    assert.deepEqual(await repositoryState(path), before);
  });
});

describe("Publish refusals", function () {
  this.timeout(TIMEOUT_MS);

  async function expectRefused(code: string): Promise<void> {
    const summary = await readSummary();
    const tagsBefore = await git(repository().path, "tag", "--list").catch(
      () => "",
    );
    const answer = await requestPublish(PUBLISH_REQUEST);

    assert.equal(summary.ready, false);
    assert.equal(summary.refusal?.code, code);
    assert.equal(answer.status, 409);
    assert.equal(answer.refusal?.code, code);
    assert.equal(
      await git(repository().path, "tag", "--list").catch(() => ""),
      tagsBefore,
    );
  }

  let current: TestRepository | undefined;
  function repository(): TestRepository {
    if (!current) throw new Error("No repository yet");
    return current;
  }

  it("refuses a folder that is not a git repository", async () => {
    current = await emptyProject();

    await expectRefused("not_a_repository");
  });

  it("refuses a folder inside another repository rather than publish that one", async () => {
    current = await emptyProject();
    await git(dirname(current.path), "init", "--quiet");
    await writeFiles(current.path, { "a.txt": "a\n" });

    await expectRefused("not_a_repository");
  });

  it("refuses a repository without origin", async () => {
    current = await newRepository();
    await git(current.path, "remote", "remove", "origin");
    await writeFiles(current.path, { "a.txt": "a\n" });

    await expectRefused("no_origin");
  });

  it("refuses an origin that does not answer, naming it without its credentials", async () => {
    current = await newRepository();
    await git(
      current.path,
      "remote",
      "set-url",
      "origin",
      "http://deploy:s3cret-token@127.0.0.1:1/shop.git",
    );
    await writeFiles(current.path, { "a.txt": "a\n" });

    await expectRefused("no_origin");
    const { refusal } = await readSummary();
    assert.match(refusal?.message ?? "", /127\.0\.0\.1:1\/shop\.git/u);
    assert.doesNotMatch(refusal?.message ?? "", /s3cret-token/u);
  });

  it("refuses a detached HEAD", async () => {
    current = await newRepository();
    await writeFiles(current.path, { "a.txt": "a\n" });
    await commitAll(current.path, "Start");
    await git(current.path, "checkout", "--quiet", "--detach");
    await writeFiles(current.path, { "a.txt": "b\n" });

    await expectRefused("detached_head");
  });

  it("refuses to publish from an environment branch", async () => {
    current = await newRepository();
    await writeFiles(current.path, { "a.txt": "a\n" });
    await commitAll(current.path, "Start");
    await git(current.path, "checkout", "--quiet", "-b", "env/preview");
    await writeFiles(current.path, { "a.txt": "b\n" });

    await expectRefused("on_environment_branch");
    assert.equal((await readSummary()).refusal?.branch, "env/preview");
  });

  it("refuses to publish from an environment branch that a tag of the same name shadows, writing nothing", async () => {
    current = await newRepository();
    await writeFiles(current.path, { "a.txt": "a\n" });
    await commitAll(current.path, "Start");
    await git(current.path, "checkout", "--quiet", "-b", "env/preview");
    await git(current.path, "tag", "env/preview");
    await writeFiles(current.path, { "a.txt": "b\n", "staged.txt": "s\n" });
    await git(current.path, "add", "staged.txt");
    const before = await repositoryState(current.path);

    await expectRefused("on_environment_branch");

    assert.equal((await readSummary()).refusal?.branch, "env/preview");
    assert.deepEqual(await repositoryState(current.path), before);
  });

  it("refuses when the working copy is the latest version already", async () => {
    current = await newRepository();
    await writeFiles(current.path, { "a.txt": "a\n" });
    await publishAndWait();

    await expectRefused("nothing_to_publish");
    assert.deepEqual((await readSummary()).files, []);
  });
});

describe("Publish refusals that repeat why git failed", function () {
  this.timeout(TIMEOUT_MS);

  let path: string;

  beforeEach(async () => {
    ({ path } = await newRepository());
    await writeFiles(path, { "a.txt": "a\n" });
  });

  it("says that origin refused the ssh key, not git's closing advice or ssh's warning", async () => {
    const ssh = join(path, ".git", "fake-ssh");
    await writeFile(
      ssh,
      `#!/bin/sh
echo "Warning: Permanently added 'git.example.test' to the list of known hosts." >&2
echo "git@git.example.test: Permission denied (publickey)." >&2
exit 255
`,
    );
    await chmod(ssh, 0o755);
    await git(path, "config", "core.sshCommand", ssh);
    const url = "git@git.example.test:acme/shop.git";
    await git(path, "remote", "set-url", "origin", url);

    const { refusal } = await readSummary();

    assert.equal(
      refusal?.message,
      `origin (${url}) did not answer: git@git.example.test: Permission denied (publickey).`,
    );
  });

  it("names the folder git cannot add to a commit, and refuses to publish", async () => {
    await writeFiles(path, { "nested/b.txt": "b\n" });
    await git(join(path, "nested"), "init", "--quiet");

    const { ready, refusal } = await readSummary();
    const answer = await requestPublish(PUBLISH_REQUEST);

    assert.equal(ready, false);
    assert.equal(refusal?.code, "unreadable_working_copy");
    assert.match(
      refusal?.message ?? "",
      /'nested\/' does not have a commit checked out/u,
    );
    assert.deepEqual([answer.status, answer.refusal], [409, refusal]);
  });

  it("says that another user owns the folder, not the command git suggests", async () => {
    process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER = "1";
    try {
      const { refusal } = await readSummary();

      assert.match(refusal?.message ?? "", /detected dubious ownership/u);
    } finally {
      delete process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER;
    }
  });
});
