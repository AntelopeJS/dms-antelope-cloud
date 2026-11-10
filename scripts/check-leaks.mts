import { execFileSync } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

/** The files that name the forbidden hosts on purpose: this script and its test. */
const SELF = ["scripts/check-leaks.mts", "scripts/check-leaks.test.mts"];

/**
 * Last labels that make a dotted name outside a URL a host: the generic and
 * country TLDs a service runs under, and the names reserved for tests and
 * private networks. A dotted name that ends otherwise is code (`env.staging`)
 * or a file name (`staging.yml`).
 */
const HOST_TLDS = new Set([
  "ai",
  "app",
  "be",
  "biz",
  "ca",
  "ch",
  "cloud",
  "co",
  "com",
  "corp",
  "de",
  "dev",
  "es",
  "eu",
  "example",
  "fr",
  "home",
  "info",
  "internal",
  "invalid",
  "io",
  "it",
  "lan",
  "local",
  "localhost",
  "net",
  "nl",
  "online",
  "org",
  "site",
  "tech",
  "test",
  "uk",
  "us",
  "xyz",
]);

/** The only `antelopejs.cloud` subdomain the repository may name: the production API. */
const ALLOWED_CLOUD_HOSTS = new Set(["api.antelopejs.cloud"]);

const URL_HOST =
  /\b[a-z][a-z0-9+.-]*:\/\/(?:[^\s/@]*@)?([^\s/?#:"'`<>()[\]{}\\,;]+)/gi;
const DOTTED_NAME = /(?<![\w.-])(?:[a-z0-9-]+\.)+[a-z0-9-]+(?![\w-])/gi;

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
    "cluster.local host",
    (host) => host === "cluster.local" || host.endsWith(".cluster.local"),
  ],
  [
    "non-production antelopejs.cloud host",
    (host) =>
      host.endsWith(".antelopejs.cloud") && !ALLOWED_CLOUD_HOSTS.has(host),
  ],
];

function hostsIn(line: string): Set<string> {
  const hosts = new Set<string>();
  for (const [, host = ""] of line.matchAll(URL_HOST)) {
    hosts.add(host.toLowerCase());
  }
  for (const [name] of line.matchAll(DOTTED_NAME)) {
    const lower = name.toLowerCase();
    if (HOST_TLDS.has(lower.slice(lower.lastIndexOf(".") + 1))) {
      hosts.add(lower);
    }
  }
  return hosts;
}

/**
 * The forbidden hosts a text names: a host with `staging` in its name, a
 * `cluster.local` host, or an `antelopejs.cloud` subdomain other than the
 * production API. The word `staging` alone, as in `env/staging`, is no host.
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

function addedLineFindings(sha: string, diff: string[]): Leak[] {
  const findings: Leak[] = [];
  let file = "";
  let lineNumber = 0;
  for (const line of diff) {
    if (line.startsWith("+++ ")) {
      file = line.slice(line.indexOf("/") + 1);
    } else if (line.startsWith("@@")) {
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
