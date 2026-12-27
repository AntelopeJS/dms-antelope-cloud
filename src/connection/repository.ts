import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { cloudSettings } from "../config";

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 5_000;
const GITHUB_HOST = "github.com";
/** The hosts GitHub serves git on: `ssh.github.com` takes SSH on port 443. */
const GITHUB_GIT_HOSTS = new Set([GITHUB_HOST, `ssh.${GITHUB_HOST}`]);
const GIT_SUFFIX = /\.git\/?$/;
const SCP_LIKE_REMOTE = /^(?:[^@/]+@)?([^:/]+):(.+)$/;

/** The origin remote of a repository, as the Connection page shows it. */
export interface GitRemote {
  /** `owner/repo` for a GitHub repository, else the URL without its credentials. */
  readonly label: string;
  /** The repository's page on GitHub, `null` elsewhere. */
  readonly webUrl: string | null;
}

/** The git repository a directory belongs to. */
export interface Repository {
  /** Its `origin` remote, `null` when it has none. */
  readonly remote: GitRemote | null;
  /** The branch checked out, `null` on a detached HEAD or outside a repository. */
  readonly branch: string | null;
}

function remoteOn(host: string, path: string, label: string): GitRemote {
  const segments = path.replace(GIT_SUFFIX, "").split("/").filter(Boolean);
  if (!GITHUB_GIT_HOSTS.has(host.toLowerCase()) || segments.length !== 2) {
    return { label, webUrl: null };
  }
  const slug = segments.join("/");
  return { label: slug, webUrl: `https://${GITHUB_HOST}/${slug}` };
}

/**
 * Reads a remote URL as git accepts it: a URL (`https://`, `ssh://`), the
 * scp-like `git@github.com:owner/repo.git`, or a local path. Credentials in
 * the URL are left out of what it gives.
 */
export function parseRemote(remote: string): GitRemote {
  const url = URL.parse(remote);
  if (url?.host) {
    url.username = "";
    url.password = "";
    return remoteOn(url.hostname, url.pathname, url.href);
  }
  const scpLike = SCP_LIKE_REMOTE.exec(remote);
  if (scpLike) {
    const [, host, path] = scpLike;
    return remoteOn(host, path, `${host}:${path}`);
  }
  return { label: remote, webUrl: null };
}

async function git(cwd: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd,
      timeout: GIT_TIMEOUT_MS,
    });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

/**
 * The `origin` remote and the current branch of the repository `cwd` is in.
 * Origin's URL is read as the owner configured it, before an `insteadOf`
 * mapping rewrites it.
 */
export async function readRepository(cwd: string): Promise<Repository> {
  const [remote, branch] = await Promise.all([
    git(cwd, ["config", "--get", "remote.origin.url"]),
    git(cwd, ["branch", "--show-current"]),
  ]);
  return { remote: remote === null ? null : parseRemote(remote), branch };
}

/** The repository the module publishes, at its `repositoryPath` option. */
export function readPublishedRepository(): Promise<Repository> {
  return readRepository(cloudSettings().repositoryPath);
}
