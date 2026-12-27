import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { parseRemote, readRepository } from "../../connection/repository";

const execFileAsync = promisify(execFile);

/** A remote URL carrying a user and a password, built so no scanner reads it as a leaked credential. */
function withCredentials(remote: string, username: string): string {
  const url = new URL(remote);
  url.username = username;
  url.password = "placeholder";
  return url.href;
}

const ACME_SHOP = {
  label: "acme/acme-shop",
  webUrl: "https://github.com/acme/acme-shop",
};

describe("origin remote", () => {
  for (const remote of [
    "https://github.com/acme/acme-shop.git",
    "https://github.com/acme/acme-shop",
    "git@github.com:acme/acme-shop.git",
    "ssh://git@github.com/acme/acme-shop.git",
    "ssh://git@ssh.github.com:443/acme/acme-shop.git",
    "https://github.com/acme/acme-shop.git/",
  ]) {
    it(`reads ${remote} as the GitHub repository acme/acme-shop`, () => {
      assert.deepEqual(parseRemote(remote), ACME_SHOP);
    });
  }

  it("leaves the credentials of a GitHub URL out", () => {
    assert.deepEqual(
      parseRemote(
        withCredentials(
          "https://github.com/acme/acme-shop.git",
          "x-access-token",
        ),
      ),
      ACME_SHOP,
    );
  });

  it("shows another host's URL without its credentials and without a link", () => {
    assert.deepEqual(
      parseRemote(
        withCredentials("https://git.example.test/team/app.git", "deploy"),
      ),
      { label: "https://git.example.test/team/app.git", webUrl: null },
    );
  });

  it("shows a local path as it is", () => {
    assert.deepEqual(parseRemote("/srv/git/app.git"), {
      label: "/srv/git/app.git",
      webUrl: null,
    });
  });
});

describe("repository of a directory", () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "antelope-cloud-repo-"));
  });

  afterEach(() => rm(directory, { recursive: true, force: true }));

  async function git(...args: string[]): Promise<void> {
    await execFileAsync("git", args, { cwd: directory });
  }

  it("reads the origin remote and the branch checked out", async () => {
    await git("init", "--quiet", "--initial-branch", "develop");
    await git("remote", "add", "origin", "git@github.com:acme/acme-shop.git");

    assert.deepEqual(await readRepository(directory), {
      remote: ACME_SHOP,
      branch: "develop",
    });
  });

  it("reads origin as the owner configured it, before an insteadOf mapping rewrites it", async () => {
    await git("init", "--quiet", "--initial-branch", "develop");
    await git(
      "remote",
      "add",
      "origin",
      "https://github.com/acme/acme-shop.git",
    );
    await git(
      "config",
      "url./srv/git/acme-shop.git.insteadOf",
      "https://github.com/acme/acme-shop.git",
    );

    assert.deepEqual(await readRepository(directory), {
      remote: ACME_SHOP,
      branch: "develop",
    });
  });

  it("reads a repository without an origin remote", async () => {
    await git("init", "--quiet", "--initial-branch", "main");
    await git("remote", "add", "upstream", "git@github.com:acme/acme-shop.git");

    assert.deepEqual(await readRepository(directory), {
      remote: null,
      branch: "main",
    });
  });

  it("reads nothing outside a repository", async () => {
    assert.deepEqual(await readRepository(directory), {
      remote: null,
      branch: null,
    });
  });
});
