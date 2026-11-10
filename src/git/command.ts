import { type ChildProcess, spawn } from "node:child_process";
import type { Readable } from "node:stream";

const GIT_TIMEOUT_MS = 60_000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const URL_CREDENTIALS = /\b([a-z][a-z\d+.-]*:\/\/)[^\s/]+@/giu;
const NEEDS_QUOTES = /[\s"'\\$`]/u;
const KILL_GRACE_MS = 5_000;
const OWN_PROCESS_GROUP = process.platform !== "win32";

/**
 * Variables that would point git at another repository, index or object
 * store than the one the module names, such as those a git hook exports.
 */
const REDIRECTING_VARIABLES = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_NAMESPACE",
];

/** What a git process printed and how it ended. */
export interface GitOutput {
  /** The exit code; `-1` when git could not start, timed out or printed too much. */
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Extra variables, standard input and time limit for one git call. */
export interface GitOptions {
  readonly env?: Readonly<Record<string, string>>;
  readonly input?: string;
  /** How long git may run before it is stopped; 60 s when left out. */
  readonly timeoutMs?: number;
}

/** A git call that ended with a non-zero exit code. */
export class GitError extends Error {
  constructor(
    readonly args: readonly string[],
    readonly output: GitOutput,
  ) {
    super(
      redactCredentials(
        `git ${args[0] ?? ""} failed: ${lastLine(output.stderr) || `exit code ${output.exitCode}`}`,
      ),
    );
    this.name = "GitError";
  }
}

/** Replaces the user and password a URL carries with `***`, up to the last `@` before the host. */
export function redactCredentials(text: string): string {
  return text.replace(URL_CREDENTIALS, "$1***@");
}

/** The git call as a shell would show it: `git commit -m "Fix the cart"`. */
export function commandLine(args: readonly string[]): string {
  const words = args.map((arg) =>
    arg === "" || NEEDS_QUOTES.test(arg) ? JSON.stringify(arg) : arg,
  );
  return redactCredentials(["git", ...words].join(" "));
}

/** The last non-empty line of a text, trimmed. */
export function lastLine(text: string): string {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return lines.pop() ?? "";
}

const ERROR_PREFIX = /^(?:error|fatal):\s*/u;
const HINT_PREFIX = "hint:";

/**
 * The first line git printed that is not a hint, without its `error:` or
 * `fatal:` prefix: `tag 'release/v1' already exists`. Empty when there is none.
 */
export function firstErrorLine(text: string): string {
  const line = text
    .split("\n")
    .map((entry) => entry.trim())
    .find((entry) => entry !== "" && !entry.startsWith(HINT_PREFIX));
  return line?.replace(ERROR_PREFIX, "") ?? "";
}

/**
 * The environment git runs in: `base` without the variables that redirect
 * git, with no terminal prompt, no ssh password dialog unless `base` asks for
 * one, and the C locale, then `extra`.
 */
export function gitEnvironment(
  base: NodeJS.ProcessEnv,
  extra?: Readonly<Record<string, string>>,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  for (const name of REDIRECTING_VARIABLES) delete env[name];
  return {
    ...env,
    SSH_ASKPASS_REQUIRE: env.SSH_ASKPASS_REQUIRE ?? "never",
    GIT_TERMINAL_PROMPT: "0",
    LC_ALL: "C",
    LANG: "C",
    ...extra,
  };
}

/** What one output stream of git printed, kept up to {@link MAX_OUTPUT_BYTES}. */
function collect(stream: Readable, onOverflow: () => void): () => string {
  const chunks: Buffer[] = [];
  let size = 0;
  stream.on("data", (chunk: Buffer) => {
    size += chunk.length;
    if (size > MAX_OUTPUT_BYTES) {
      onOverflow();
      return;
    }
    chunks.push(chunk);
  });
  return () => Buffer.concat(chunks).toString("utf8");
}

/**
 * The git calls not closed yet, whose process groups are asked to stop when the
 * DMS process exits, git itself ended or not.
 */
const running = new Set<ChildProcess>();

/** Sends a signal to a process or a process group, which may be gone already. */
function signal(target: number, name: NodeJS.Signals): void {
  try {
    process.kill(target, name);
  } catch {
    return;
  }
}

/**
 * Sends a signal to git and to what it started, such as ssh or a hook, which
 * share its process group. A git that already ended is left alone, so its
 * process id, which the system may reuse, is never signalled.
 */
function signalGit(child: ChildProcess, name: NodeJS.Signals): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (child.signalCode !== null) return;
  if (OWN_PROCESS_GROUP) signal(-child.pid, name);
  else child.kill(name);
}

/**
 * Kills what is left of git's process group, such as a hook that ignored the
 * request to stop, even after git itself ended. Only a call that has not
 * closed is signalled: some member of the group still holds git's output
 * then, so the group's id still belongs to it.
 */
function killGitGroup(child: ChildProcess): void {
  if (child.pid === undefined || !running.has(child)) return;
  if (OWN_PROCESS_GROUP) signal(-child.pid, "SIGKILL");
  else signalGit(child, "SIGKILL");
}

/**
 * Asks git to stop, which lets it remove its lock files such as
 * `.git/index.lock`, then kills its whole process group after
 * {@link KILL_GRACE_MS}.
 */
function stopGit(child: ChildProcess): void {
  signalGit(child, "SIGTERM");
  setTimeout(() => killGitGroup(child), KILL_GRACE_MS).unref();
}

process.once("exit", () => {
  for (const child of running) {
    if (child.pid === undefined) continue;
    if (OWN_PROCESS_GROUP) signal(-child.pid, "SIGTERM");
    else signalGit(child, "SIGTERM");
  }
});

/**
 * Runs git in a repository, with no shell, no prompt, the C locale and the
 * time limit `options` gives, and resolves with its output whatever its exit
 * code. On Linux and macOS git runs in a session of its own, without the DMS's
 * terminal, so ssh cannot ask for a passphrase or a host key there, whatever
 * ssh the user's configuration names.
 */
export function runGit(
  repository: string,
  args: readonly string[],
  options: GitOptions = {},
): Promise<GitOutput> {
  const timeoutMs = options.timeoutMs ?? GIT_TIMEOUT_MS;
  return new Promise((resolve) => {
    const child = spawn("git", ["-C", repository, ...args], {
      env: gitEnvironment(process.env, options.env),
      detached: OWN_PROCESS_GROUP,
      stdio: ["pipe", "pipe", "pipe"],
    });
    running.add(child);
    let failure: string | null = null;
    const stop = (reason: string): void => {
      if (failure !== null) return;
      failure = reason;
      stopGit(child);
    };
    const timer = setTimeout(
      () => stop(`git did not finish within ${timeoutMs / 1_000} s`),
      timeoutMs,
    );
    const overflow = (): void =>
      stop(`git printed more than ${MAX_OUTPUT_BYTES / 1024 / 1024} MiB`);
    const stdout = collect(child.stdout, overflow);
    const stderr = collect(child.stderr, overflow);
    const finish = (exitCode: number | null): void => {
      clearTimeout(timer);
      running.delete(child);
      resolve(
        failure === null && exitCode !== null
          ? { exitCode, stdout: stdout(), stderr: stderr() }
          : {
              exitCode: -1,
              stdout: stdout(),
              stderr: `${stderr()}${failure ?? "git ended without an exit code"}`,
            },
      );
    };
    child.on("error", (error) => {
      failure ??= error.message;
      finish(null);
    });
    child.on("close", finish);
    child.stdin.on("error", ignoreInputClosedByGit);
    child.stdin.end(options.input ?? "");
  });
}

/**
 * Git may exit before it reads its standard input, as when it fails early.
 * Writing to it then fails with `EPIPE`, which says nothing the exit code does
 * not, and must not end the process as an unhandled stream error.
 */
function ignoreInputClosedByGit(): void {}

/**
 * Runs git and resolves with what it printed on standard output.
 *
 * @throws {GitError} When git exits with a non-zero code.
 */
export async function git(
  repository: string,
  args: readonly string[],
  options: GitOptions = {},
): Promise<string> {
  const output = await runGit(repository, args, options);
  if (output.exitCode !== 0) throw new GitError(args, output);
  return output.stdout;
}
