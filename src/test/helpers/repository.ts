import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { TEST_REPOSITORY_VARIABLE } from "../stack";

const execFileAsync = promisify(execFile);

/** Who the commits and tags the tests make outside the module are written as. */
export const REPOSITORY_AUTHOR = {
  name: "Repo Author",
  email: "author@example.test",
};

/** The branch the test repositories work on. */
export const WORK_BRANCH = "develop";

const IDENTITY = {
  GIT_AUTHOR_NAME: REPOSITORY_AUTHOR.name,
  GIT_AUTHOR_EMAIL: REPOSITORY_AUTHOR.email,
  GIT_COMMITTER_NAME: REPOSITORY_AUTHOR.name,
  GIT_COMMITTER_EMAIL: REPOSITORY_AUTHOR.email,
};

/** The module's repository, a bare `origin` next to it, and a second clone of origin. */
export interface TestRepository {
  /** The working repository the module publishes. */
  readonly path: string;
  /**
   * The bare repository behind `origin`, at a new path for each repository:
   * the module reuses origin's refs per origin URL for 30 s, which must never
   * answer for the origin of an earlier test.
   */
  readonly origin: string;
  /** Where {@link cloneOrigin} puts a second clone of origin. */
  readonly other: string;
}

/** Runs git in a folder as {@link REPOSITORY_AUTHOR} and answers its output without the final newline. */
export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", ["-C", cwd, ...args], {
    env: { ...process.env, ...IDENTITY },
  });
  return stdout.trimEnd();
}

function projectPath(): string {
  const path = process.env[TEST_REPOSITORY_VARIABLE];
  if (!path) {
    throw new Error(`The harness did not set ${TEST_REPOSITORY_VARIABLE}`);
  }
  return path;
}

/**
 * Empties the module's repository folder and what lies next to it, and
 * answers their paths. The folder is left as a plain folder, no repository.
 */
export async function emptyProject(): Promise<TestRepository> {
  const path = projectPath();
  const root = dirname(path);
  const repository = {
    path,
    origin: join(root, `origin-${randomUUID()}.git`),
    other: join(root, "other"),
  };
  await Promise.all(
    [path, repository.origin, repository.other, join(root, ".git")].map(
      (folder) => rm(folder, { recursive: true, force: true }),
    ),
  );
  await mkdir(path);
  return repository;
}

/** A new repository on {@link WORK_BRANCH} with an empty bare repository as origin. */
export async function newRepository(): Promise<TestRepository> {
  const repository = await emptyProject();
  await git(
    repository.path,
    "init",
    "--quiet",
    `--initial-branch=${WORK_BRANCH}`,
  );
  await git(repository.path, "init", "--quiet", "--bare", repository.origin);
  await git(repository.path, "remote", "add", "origin", repository.origin);
  return repository;
}

/** Writes files of the working copy, creating their folders. */
export async function writeFiles(
  cwd: string,
  files: Readonly<Record<string, string | Uint8Array>>,
): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    const file = join(cwd, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  }
}

/** Deletes a file of the working copy. */
export async function removeFile(cwd: string, name: string): Promise<void> {
  await rm(join(cwd, name));
}

/** Commits every change of the working copy and answers the new commit. */
export async function commitAll(cwd: string, message: string): Promise<string> {
  await git(cwd, "add", "--all");
  await git(cwd, "commit", "--quiet", "-m", message);
  return git(cwd, "rev-parse", "HEAD");
}

/** Tags HEAD as a version, the way a publish from another machine would. */
export async function tagRelease(
  cwd: string,
  number: number,
  message = `Version ${number}`,
): Promise<void> {
  await git(cwd, "tag", "-a", `release/v${number}`, "-m", message);
}

/** Clones origin into {@link TestRepository.other}, on {@link WORK_BRANCH}. */
export async function cloneOrigin(repository: TestRepository): Promise<string> {
  await git(
    dirname(repository.other),
    "clone",
    "--quiet",
    "--branch",
    WORK_BRANCH,
    repository.origin,
    repository.other,
  );
  return repository.other;
}

/** Pushes a commit to origin's {@link WORK_BRANCH} from a second clone, so that origin holds a commit the module's repository lacks. */
export async function pushFromAnotherClone(
  repository: TestRepository,
): Promise<void> {
  const other = await cloneOrigin(repository);
  await writeFiles(other, { "elsewhere.txt": "x\n" });
  await commitAll(other, "Pushed from another machine");
  await git(other, "push", "--quiet", "origin", WORK_BRANCH);
}

/** Installs a git hook in the module's repository. */
export async function installHook(
  repository: TestRepository,
  hook: string,
  script: string,
): Promise<void> {
  const file = join(repository.path, ".git", "hooks", hook);
  await writeFile(file, `#!/bin/sh\nset -e\n${script}\n`);
  await chmod(file, 0o755);
}

/** The object a ref names in a repository, or `null` when it has no such ref. */
export async function refObject(
  cwd: string,
  ref: string,
): Promise<string | null> {
  const output = await git(cwd, "for-each-ref", "--format=%(objectname)", ref);
  return output === "" ? null : output;
}
