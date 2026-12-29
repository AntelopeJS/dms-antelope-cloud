import { execFileSync } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

/** The files that name the forbidden hosts on purpose: this script and its test. */
const SELF = ["scripts/check-leaks.mts", "scripts/check-leaks.test.mts"];

/**
 * Domains under which a dotted name outside a URL is a host: the Antelope
 * domains and the Kubernetes cluster domain. Any other dotted name may be code
 * (`environments.staging.app`) or a file (`vite.config.staging.ts`), so only
 * its URL form (`https://staging.acme.dev`) is checked.
 */
const BARE_HOST_DOMAINS = [
  "antelopejs.cloud",
  "antelopejs.com",
  "antelopejs.io",
  "cluster.local",
];

/** The only `antelopejs.cloud` subdomain the repository may name: the production API. */
const ALLOWED_CLOUD_HOSTS = new Set(["api.antelopejs.cloud"]);

/**
 * What a URL holds between its scheme and its path, its slashes escaped or
 * not (`https:\/\/host\/path`).
 */
const URL_AUTHORITY =
  /\b[a-z][a-z0-9+.-]*:\\*\/\\*\/(?=(?<authority>[^\s/?#]*))/gi;
/**
 * The host at the start of a text, read as host-name characters only:
 * trailing dots and punctuation (`https://host.`, `**https://host**`) stay
 * out of it, and a template such as `https://$STAGING_HOST` names no host.
 */
const LEADING_HOST = /^(?:\*\.)?[a-z0-9_-]+(?:\.[a-z0-9_-]+)*/i;
/**
 * A template that stands for a label of a host, for its start or for the end
 * of a password, such as `${slug}.`, `{{ name }}-`, `<owner/name>.` or
 * `$TOKEN@`. Braces around a whole URL are no template.
 */
const HOST_TEMPLATE =
  /(?:\$?\{+(?:(?!:\\*\/\\*\/)[^{}])*\}+|<[\w-]+(?:\/[\w-]+)*>|\$[a-z_]\w*)(?=[.@-])/gi;
const DOTTED_NAME =
  /(?<![a-z0-9-])(?:\*\.)?(?:[a-z0-9-]+\.)+[a-z0-9-]+(?![a-z0-9-])/gi;

/** A forbidden host found in a text. */
export interface Leak {
  path: string;
  line: number;
  rule: string;
  host: string;
}

/** What a host must not be, by rule name. */
const RULES: [string, (host: string) => boolean][] = [
  ["staging host", (host) => host.includes("staging")],
  [
    "cluster-internal host",
    (host) =>
      host === "cluster.local" ||
      host.endsWith(".cluster.local") ||
      host.endsWith(".svc"),
  ],
  [
    "non-production antelopejs.cloud host",
    (host) =>
      host.endsWith(".antelopejs.cloud") && !ALLOWED_CLOUD_HOSTS.has(host),
  ],
];

function isBareHost(name: string): boolean {
  const host = name.toLowerCase();
  return BARE_HOST_DOMAINS.some(
    (domain) => host === domain || host.endsWith(`.${domain}`),
  );
}

function leadingHosts(texts: string[]): string[] {
  return texts.flatMap((text) => LEADING_HOST.exec(text)?.[0] ?? []);
}

/**
 * The hosts the authority of a URL may name: the one after each `@`, because a
 * password may hold one too, or the one at its start when none follows.
 */
function authorityHosts(authority: string): string[] {
  const [start = "", ...afterAt] = authority.split("@");
  const hosts = leadingHosts(afterAt);
  return hosts.length > 0 ? hosts : leadingHosts([start]);
}

function hostsIn(line: string): Set<string> {
  const hosts = new Set<string>();
  const spelled = line.replace(HOST_TEMPLATE, "_");
  for (const { groups } of spelled.matchAll(URL_AUTHORITY)) {
    for (const host of authorityHosts(groups?.authority ?? "")) {
      hosts.add(host.toLowerCase());
    }
  }
  for (const [name] of line.matchAll(DOTTED_NAME)) {
    if (isBareHost(name)) hosts.add(name.toLowerCase());
  }
  return hosts;
}

/**
 * The forbidden hosts a text names: a host with `staging` in its name, an
 * in-cluster service host (`.svc`, `cluster.local`), or an `antelopejs.cloud`
 * subdomain other than the production API. A host is the host of a URL
 * (`.svc` names included), or a dotted name under an Antelope domain or the
 * cluster domain. A template in a URL host reads as `_`. The word
 * `staging` alone, as in `env/staging`, is no host.
 *
 * @param path Where the text comes from, copied into each finding.
 * @param content The text.
 */
export function findLeaks(path: string, content: string): Leak[] {
  return content.split("\n").flatMap((text, index) =>
    [...hostsIn(text)].flatMap((host) =>
      RULES.filter(([, breaks]) => breaks(host)).map(([rule]) => ({
        path,
        line: index + 1,
        rule,
        host,
      })),
    ),
  );
}

function git(args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 30 });
}

async function readText(path: string): Promise<string | null> {
  const stats = await lstat(path).catch(() => null);
  if (!stats?.isFile()) return null;
  const buffer = await readFile(path);
  return buffer.includes(0) ? null : buffer.toString("utf8");
}

async function scanFiles(
  paths: string[],
  label: (path: string) => string,
): Promise<Leak[]> {
  const findings: Leak[] = [];
  for (const path of paths) {
    const text = await readText(path);
    if (text !== null) findings.push(...findLeaks(label(path), text));
  }
  return findings;
}

function scanWorkingTree(): Promise<Leak[]> {
  const paths = git([
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
  ])
    .split("\0")
    .filter((path) => path && !SELF.includes(path));
  return scanFiles(paths, (path) => path);
}

async function scanTarball(): Promise<Leak[]> {
  const folder = await mkdtemp(join(tmpdir(), "antelope-cloud-leaks-"));
  try {
    execFileSync("pnpm", ["pack", "--pack-destination", folder], {
      stdio: "pipe",
    });
    const [tarball] = (await readdir(folder)).filter((name) =>
      name.endsWith(".tgz"),
    );
    const contents = join(folder, "contents");
    await mkdir(contents);
    if (!tarball) throw new Error("pnpm pack wrote no tarball");
    execFileSync("tar", ["-xzf", join(folder, tarball), "-C", contents]);
    const entries = await readdir(contents, {
      recursive: true,
      withFileTypes: true,
    });
    const files = entries
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name));
    return await scanFiles(
      files,
      (path) => `${tarball}:${relative(contents, path)}`,
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

function scanCommitMessages(): Leak[] {
  return git(["log", "--format=%x01%h%n%B", "HEAD"])
    .split("\x01")
    .filter(Boolean)
    .flatMap((entry) => {
      const [sha, ...message] = entry.split("\n");
      return findLeaks(`commit ${sha ?? ""} message`, message.join("\n"));
    });
}

/**
 * The forbidden hosts on the added lines of one commit.
 *
 * @param sha The commit, copied into each finding.
 * @param diff The lines of its patch.
 */
export function addedLineFindings(sha: string, diff: string[]): Leak[] {
  const findings: Leak[] = [];
  let file = "";
  let lineNumber = 0;
  let inHunk = false;
  for (const line of diff) {
    if (line.startsWith("diff --git ")) {
      inHunk = false;
    } else if (!inHunk && line.startsWith("+++ ")) {
      file = line.slice(line.indexOf("/") + 1);
    } else if (line.startsWith("@@")) {
      inHunk = true;
      lineNumber = Number(/\+(\d+)/.exec(line)?.[1] ?? 0);
    } else if (line.startsWith("+")) {
      const at = lineNumber;
      lineNumber += 1;
      for (const finding of findLeaks(`commit ${sha} ${file}`, line.slice(1))) {
        findings.push({ ...finding, line: at });
      }
    }
  }
  return findings;
}

function scanAddedLines(): Leak[] {
  const log = git([
    "log",
    "-p",
    "--unified=0",
    "--no-color",
    "--no-ext-diff",
    "--diff-merges=first-parent",
    "--format=%x01%h",
    "HEAD",
    "--",
    ".",
    ...SELF.map((path) => `:(exclude)${path}`),
  ]);
  return log
    .split("\x01")
    .filter(Boolean)
    .flatMap((commit) => {
      const [sha, ...diff] = commit.split("\n");
      return addedLineFindings(sha ?? "", diff);
    });
}

async function main(): Promise<void> {
  const findings = [
    ...(await scanWorkingTree()),
    ...(await scanTarball()),
    ...scanCommitMessages(),
    ...scanAddedLines(),
  ];
  for (const { path, line, rule, host } of findings) {
    console.error(`${path}:${line}: ${rule}: ${host}`);
  }
  process.exitCode = findings.length > 0 ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await main();
}
