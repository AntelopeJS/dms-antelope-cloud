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
 * Removes a folder a git child of the module may still be writing into: a
 * late ref or lock file makes the first `rmdir` fail with ENOTEMPTY, so the
 * removal retries until the child's writes stop.
 */
const REMOVE_OPTIONS = {
  recursive: true,
  force: true,
  maxRetries: 20,
  retryDelay: 100,
} as const;

/**
 * Empties the module's repository folder, or the folder `path`, and what lies
 * next to it, and answers their paths. The folder is left as a plain folder,
 * no repository.
 */
export async function emptyProject(
  path = projectPath(),
): Promise<TestRepository> {
  const root = dirname(path);
  const repository = {
    path,
    origin: join(root, `origin-${randomUUID()}.git`),
    other: join(root, "other"),
  };
  await Promise.all(
    [path, repository.origin, repository.other, join(root, ".git")].map(
      (folder) => rm(folder, REMOVE_OPTIONS),
    ),
  );
  await mkdir(path, { recursive: true });
  return repository;
}

/**
 * A new repository on {@link WORK_BRANCH} with an empty bare repository as
 * origin, in the module's repository folder or at `path`.
 */
export async function newRepository(
  path = projectPath(),
): Promise<TestRepository> {
  const repository = await emptyProject(path);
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

/** The GitHub repository that {@link nameOriginOnGitHub} names origin after. */
export const GITHUB_REPOSITORY = "acme/acme-shop";

/**
 * Names origin by the GitHub URL of {@link GITHUB_REPOSITORY}, as an owner
 * configures it, and maps that URL to the bare repository `origin` with
 * `url.<origin>.insteadOf`, so that git reaches the bare one.
 */
async function nameOriginOnGitHub(path: string, origin: string): Promise<void> {
  const url = `https://github.com/${GITHUB_REPOSITORY}.git`;
  await git(path, "remote", "set-url", "origin", url);
  await git(path, "config", `url.${origin}.insteadOf`, url);
}

/**
 * A new repository, as {@link newRepository} makes it, whose origin a GitHub
 * URL names and git reaches as the bare repository.
 */
export async function newGitHubRepository(
  path = projectPath(),
): Promise<TestRepository> {
  const repository = await newRepository(path);
  await nameOriginOnGitHub(repository.path, repository.origin);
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

/** The commit each stage of a test pipeline serves. */
export interface PipelineCommits {
  readonly production: string;
  readonly staging: string;
  readonly preview: string;
}

async function commitVersionOf(cwd: string, stage: string): Promise<string> {
  await writeFiles(cwd, { "version.txt": `${stage}\n` });
  return commitAll(cwd, `Version served on ${stage}`);
}

/**
 * Commits the version Production serves, then Staging's, then Preview's, on
 * {@link WORK_BRANCH}, and pushes each to its `env/<stage>` branch on origin.
 */
export async function pushPipeline(cwd: string): Promise<PipelineCommits> {
  const production = await commitVersionOf(cwd, "production");
  const staging = await commitVersionOf(cwd, "staging");
  const preview = await commitVersionOf(cwd, "preview");
  await git(
    cwd,
    "push",
    "--quiet",
    "origin",
    WORK_BRANCH,
    `${production}:refs/heads/env/production`,
    `${staging}:refs/heads/env/staging`,
    `${preview}:refs/heads/env/preview`,
  );
  return { production, staging, preview };
}

/** The commit origin's `branch` points to, as `git ls-remote` lists it: `null` for none. */
export async function originBranch(
  cwd: string,
  branch: string,
): Promise<string | null> {
  const listed = await git(cwd, "ls-remote", "origin", `refs/heads/${branch}`);
  const [commit = ""] = listed.split("\t");
  return commit === "" ? null : commit;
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

/** Where a script of the repository waits until the test lets it go on. */
interface Gate {
  /** The shell line that waits. */
  readonly wait: string;
  open(): Promise<void>;
}

/** A closed gate for the hooks and origin scripts of `repository`. */
export function heldBy(repository: TestRepository): Gate {
  const file = join(repository.path, ".git", "gate-open");
  return {
    wait: `while [ ! -e "${file}" ]; do sleep 0.02; done`,
    open: () => writeFile(file, ""),
  };
}

/**
 * Runs `script` each time the module's repository reaches origin, before
 * origin answers: `upload-pack` serves its reads of origin, `receive-pack`
 * its pushes.
 */
export async function beforeOriginAnswers(
  repository: TestRepository,
  program: "upload-pack" | "receive-pack",
  script: string,
): Promise<void> {
  const file = join(repository.path, ".git", `before-${program}`);
  await writeFile(
    file,
    `#!/bin/sh\nset -e\n${script}\nexec git-${program} "$@"\n`,
  );
  await chmod(file, 0o755);
  await git(
    repository.path,
    "config",
    `remote.origin.${program.replace("-", "")}`,
    file,
  );
}

/** The object a ref names in a repository, or `null` when it has no such ref. */
export async function refObject(
  cwd: string,
  ref: string,
): Promise<string | null> {
  const output = await git(cwd, "for-each-ref", "--format=%(objectname)", ref);
  return output === "" ? null : output;
}

/** Every ref origin holds and every ref the work tree holds: what a git write would change. */
export async function gitState(repository: TestRepository): Promise<string[]> {
  return [
    await git(repository.path, "ls-remote", "origin"),
    await git(repository.path, "for-each-ref"),
    await git(repository.path, "status", "--porcelain"),
  ];
}
