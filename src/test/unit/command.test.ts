import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  access,
  chmod,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  commandLine,
  gitEnvironment,
  redactCredentials,
  runGit,
} from "../../git/command";
import { stepFailure } from "../../git/publish-steps";
import { withHastenedTimers } from "../helpers/timers";

const SLEEP_ALIAS = ["-c", "alias.wait=!sleep 0.3", "wait"];

describe("git logs", () => {
  it("hides the user and password of a URL", () => {
    assert.equal(
      redactCredentials(
        "fatal: unable to access 'https://deploy:s3cret@git.example.test/shop.git/'",
      ),
      "fatal: unable to access 'https://***@git.example.test/shop.git/'",
    );
  });

  it("hides a token used as a URL's user", () => {
    assert.equal(
      redactCredentials("To https://ghp_token123@git.example.test/shop.git"),
      "To https://***@git.example.test/shop.git",
    );
  });

  it("hides a password that holds an @ up to the host", () => {
    assert.equal(
      redactCredentials(
        "To https://user:p@ss@git.example.test/x.git and https://git.example.test/y@z",
      ),
      "To https://***@git.example.test/x.git and https://git.example.test/y@z",
    );
  });

  it("quotes the arguments a shell would split", () => {
    assert.equal(
      commandLine(["commit", "-m", "Add quote page"]),
      'git commit -m "Add quote page"',
    );
  });
});

describe("git environment", () => {
  it("keeps ssh from opening a password dialog unless the environment asks for one", () => {
    assert.deepEqual(
      [
        gitEnvironment({}).SSH_ASKPASS_REQUIRE,
        gitEnvironment({ SSH_ASKPASS_REQUIRE: "force" }).SSH_ASKPASS_REQUIRE,
      ],
      ["never", "force"],
    );
  });

  it("drops the variables that point git at another repository, and turns off the terminal prompt", () => {
    const env = gitEnvironment({
      GIT_DIR: "/elsewhere/.git",
      GIT_INDEX_FILE: "/elsewhere/index",
      PATH: "/usr/bin",
    });

    assert.deepEqual(
      [env.GIT_DIR, env.GIT_INDEX_FILE, env.PATH, env.GIT_TERMINAL_PROMPT],
      [undefined, undefined, "/usr/bin", "0"],
    );
  });
});

describe("git calls", () => {
  it("survives git exiting before it reads its standard input", async () => {
    const input = "x".repeat(4 * 1024 * 1024);

    const output = await runGit(tmpdir(), ["--version"], { input });

    assert.equal(output.exitCode, 0);
    assert.match(output.stdout, /^git version /);
  });

  it("stops a call at the time limit that call sets, and leaves other calls their own", async () => {
    const stopped = await runGit(tmpdir(), SLEEP_ALIAS, { timeoutMs: 100 });
    const finished = await runGit(tmpdir(), SLEEP_ALIAS);

    assert.equal(stopped.exitCode, -1);
    assert.match(stopped.stderr, /git did not finish within 0\.1 s/u);
    assert.equal(finished.exitCode, 0);
  });
});

/** The session a process belongs to, as `ps` reports it. */
function sessionOf(pid: number): string {
  return execFileSync("ps", ["-o", "sid=", "-p", String(pid)], {
    encoding: "utf8",
  }).trim();
}

describe("git and ssh", () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "antelope-cloud-ssh-"));
    execFileSync("git", ["init", "--quiet", folder]);
    const ssh = join(folder, "fake-ssh");
    await writeFile(
      ssh,
      `#!/bin/sh\nps -o sid= -p $$ | tr -d ' ' > "${join(folder, "session")}"\nexit 1\n`,
    );
    await chmod(ssh, 0o755);
    execFileSync("git", ["-C", folder, "config", "core.sshCommand", ssh]);
  });

  afterEach(() => rm(folder, { recursive: true, force: true }));

  it("runs the ssh command the repository's git config names, in a session of its own, so ssh has no terminal to prompt on", async () => {
    await runGit(folder, ["ls-remote", "ssh://git.example.test/shop.git"]);

    const session = (await readFile(join(folder, "session"), "utf8")).trim();
    assert.notEqual(session, "");
    assert.notEqual(session, sessionOf(process.pid));
  });
});

describe("a git call past its time limit", () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "antelope-cloud-lock-"));
    execFileSync("git", ["init", "--quiet", folder]);
    const hook = join(folder, ".git", "hooks", "pre-commit");
    await writeFile(hook, "#!/bin/sh\nsleep 5\n");
    await chmod(hook, 0o755);
    await writeFile(join(folder, "file.txt"), "content\n");
    execFileSync("git", ["-C", folder, "add", "file.txt"]);
  });

  afterEach(() => rm(folder, { recursive: true, force: true }));

  it("lets git remove the index lock it holds, so the next commit can run", async () => {
    const output = await runGit(
      folder,
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.test",
        "commit",
        "--all",
        "-m",
        "Slow hook",
      ],
      { timeoutMs: 500 },
    );

    assert.equal(output.exitCode, -1);
    await assert.rejects(access(join(folder, ".git", "index.lock")));
  });

  it("reports the time limit, not what a hook printed before it", async () => {
    await writeFile(
      join(folder, ".git", "hooks", "pre-commit"),
      "#!/bin/sh\necho 'Running checks'\nsleep 5\n",
    );

    const output = await runGit(folder, ["commit", "-m", "Slow hook"], {
      env: {
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.test",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.test",
      },
      timeoutMs: 500,
    });

    assert.match(output.stderr, /Running checks/u);
    assert.equal(
      stepFailure("commit", output),
      "The commit failed: git did not finish within 0.5 s",
    );
  });
});

/** Whether the system still has the process, one that ended but was not reaped yet included. */
function exists(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

describe("a hook that ignores the request to stop", function () {
  this.timeout(10_000);
  withHastenedTimers();
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "antelope-cloud-stubborn-"));
    execFileSync("git", ["init", "--quiet", folder]);
    const hook = join(folder, ".git", "hooks", "pre-commit");
    await writeFile(
      hook,
      `#!/bin/sh\ntrap '' TERM\necho $$ > "${join(folder, "hook.pid")}"\nsleep 30\n`,
    );
    await chmod(hook, 0o755);
    await writeFile(join(folder, "file.txt"), "content\n");
    execFileSync("git", ["-C", folder, "add", "file.txt"]);
  });

  afterEach(() => rm(folder, { recursive: true, force: true }));

  it("is killed with git's group once the grace period ends, so the call ends", async () => {
    const output = await runGit(
      folder,
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.test",
        "commit",
        "-m",
        "Stubborn hook",
      ],
      { timeoutMs: 500 },
    );

    assert.equal(output.exitCode, -1);
    const hookPid = Number(await readFile(join(folder, "hook.pid"), "utf8"));
    while (exists(hookPid)) await sleep(20);
  });
});

describe("a git call that leaves a process running in a session of its own", function () {
  this.timeout(10_000);
  withHastenedTimers();
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "antelope-cloud-detached-"));
    execFileSync("git", ["init", "--quiet", folder]);
  });

  afterEach(async () => {
    process.kill(Number(await readFile(join(folder, "left.pid"), "utf8")));
    await rm(folder, { recursive: true, force: true });
  });

  it("does not keep the call past its time limit", async () => {
    const left = `echo $$ > "${join(folder, "left.pid")}"; exec sleep 15`;

    const output = await runGit(
      folder,
      ["-c", `alias.leave=!setsid sh -c '${left}' &`, "leave"],
      { timeoutMs: 500 },
    );

    assert.equal(output.exitCode, -1);
  });
});
