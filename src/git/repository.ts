import { realpath } from "node:fs/promises";
import { git, lastLine, redactCredentials, runGit } from "./command";
import { notARepository, type Refusal } from "./refusal";
import { branchOfRef, environmentOfBranch, releaseNumber } from "./refs";

/** What origin answered when the module listed its refs, or why it did not. */
export type OriginState =
  | { readonly kind: "missing" }
  | {
      readonly kind: "unreachable";
      readonly url: string;
      readonly reason: string;
    }
  | {
      readonly kind: "reachable";
      readonly url: string;
      /** Each listed ref origin holds and the object it points to, peeled tags as `<ref>^{}`. */
      readonly refs: ReadonlyMap<string, string>;
    };

/** A version as its annotated `release/v<N>` tag records it. */
export type Release = {
  readonly number: number;
  readonly tag: string;
  /** The id of the annotated tag object, which origin lists for the tag when it holds the same one. */
  readonly object: string;
  /** The tag message's subject, "Version <N>" when it has none. */
  readonly name: string;
  /** The tag message after its subject. */
  readonly notes: string;
  /** The tagged commit. */
  readonly commit: string;
  /** The subject of the tagged commit. */
  readonly message: string;
  readonly tagger: { readonly name: string; readonly email: string };
  /** The tagger date, ISO 8601. */
  readonly taggedAt: string;
};

/** What the module reads of the repository before it shows or publishes anything. */
export type RepositorySnapshot = {
  readonly path: string;
  /** The branch HEAD names, `null` when HEAD is detached. */
  readonly branch: string | null;
  /** The commit HEAD points to, `null` on a branch with no commit yet. */
  readonly head: string | null;
  /** The id of the empty tree in this repository's hash. */
  readonly emptyTree: string;
  /** The annotated `release/v<N>` tags of the repository, newest first. */
  readonly releases: readonly Release[];
  /** The highest N of every `release/v<N>` tag, local or on origin, 0 for none. */
  readonly highestReleaseNumber: number;
  /** Each local `env/<name>` branch and the commit it points to. */
  readonly localEnvironments: ReadonlyMap<string, string>;
  readonly origin: OriginState;
};

/** The repository as read, or why the folder is not one. */
export type RepositoryRead =
  | { readonly kind: "refused"; readonly refusal: Refusal }
  | { readonly kind: "read"; readonly snapshot: RepositorySnapshot };

const RELEASE_FIELDS = [
  "%(refname:strip=2)",
  "%(objectname)",
  "%(objecttype)",
  "%(*objecttype)",
  "%(*objectname)",
  "%(contents:subject)",
  "%(contents:body)",
  "%(taggername)",
  "%(taggeremail)",
  "%(taggerdate:iso-strict)",
  "%(*subject)",
];
const ENVIRONMENT_FIELDS = ["%(refname:strip=2)", "%(objectname)"];
const ANNOTATED = "tag";
const COMMIT = "commit";
const PEELED_SUFFIX = "^{}";
/** The refs of origin the module reads: its branches and its version tags. */
const ORIGIN_REFS = ["refs/heads/*", "refs/tags/release/*"];
const EMAIL_BRACKETS = /^<|>$/gu;

/**
 * Splits `for-each-ref` output written with fields joined and ended by NUL:
 * each record is `fieldCount` fields, and the newline git writes after a
 * record starts the first field of the next one.
 */
function parseRecords(output: string, fieldCount: number): string[][] {
  const tokens = output.split("\0");
  const records: string[][] = [];
  for (
    let start = 0;
    start + fieldCount <= tokens.length;
    start += fieldCount
  ) {
    const record = tokens.slice(start, start + fieldCount);
    record[0] = (record[0] ?? "").replace(/^\n/u, "");
    records.push(record);
  }
  return records;
}

function forEachRefFormat(fields: readonly string[]): string {
  return `--format=${fields.join("%00")}%00`;
}

function parseRelease(fields: readonly string[]): Release | null {
  const [
    tag = "",
    object = "",
    type,
    peeledType,
    commit = "",
    subject = "",
    body = "",
    taggerName = "",
    taggerEmail = "",
    taggedAt = "",
    message = "",
  ] = fields;
  const number = releaseNumber(tag);
  if (number === null || type !== ANNOTATED || peeledType !== COMMIT) {
    return null;
  }
  return {
    number,
    tag,
    object,
    name: subject.trim() || `Version ${number}`,
    notes: body.trim(),
    commit,
    message,
    tagger: {
      name: taggerName,
      email: taggerEmail.replace(EMAIL_BRACKETS, ""),
    },
    taggedAt,
  };
}

async function readReleases(
  path: string,
): Promise<{ releases: Release[]; highest: number }> {
  const output = await git(path, [
    "for-each-ref",
    forEachRefFormat(RELEASE_FIELDS),
    "refs/tags/release/",
  ]);
  const records = parseRecords(output, RELEASE_FIELDS.length);
  const releases = records
    .map(parseRelease)
    .filter((release) => release !== null)
    .sort((a, b) => b.number - a.number);
  const highest = Math.max(
    0,
    ...records.map(([tag = ""]) => releaseNumber(tag) ?? 0),
  );
  return { releases, highest };
}

async function readLocalEnvironments(
  path: string,
): Promise<Map<string, string>> {
  const output = await git(path, [
    "for-each-ref",
    forEachRefFormat(ENVIRONMENT_FIELDS),
    "refs/heads/env/",
  ]);
  const environments = new Map<string, string>();
  for (const [branch = "", commit = ""] of parseRecords(
    output,
    ENVIRONMENT_FIELDS.length,
  )) {
    const name = environmentOfBranch(branch);
    if (name !== null) environments.set(name, commit);
  }
  return environments;
}

/** Parses `git ls-remote` output into each ref and the object it points to. */
function parseRemoteRefs(output: string): Map<string, string> {
  const refs = new Map<string, string>();
  for (const line of output.split("\n")) {
    const [object = "", ref = ""] = line.split("\t");
    if (ref !== "") refs.set(ref, object);
  }
  return refs;
}

async function originUrl(path: string): Promise<string | null> {
  const remote = await runGit(path, ["remote", "get-url", "origin"]);
  return remote.exitCode === 0 ? remote.stdout.trim() : null;
}

async function listOrigin(
  path: string,
  url: string,
  refs: readonly string[],
): Promise<OriginState> {
  const listing = await runGit(path, [
    "ls-remote",
    "--heads",
    "--tags",
    "origin",
    ...refs,
  ]);
  if (listing.exitCode !== 0) {
    return {
      kind: "unreachable",
      url: redactCredentials(url),
      reason: redactCredentials(lastLine(listing.stderr)),
    };
  }
  return {
    kind: "reachable",
    url: redactCredentials(url),
    refs: parseRemoteRefs(listing.stdout),
  };
}

/**
 * Lists the refs origin holds, asking it over the network.
 *
 * @param refs Patterns of the refs to list.
 */
export async function readOrigin(
  path: string,
  refs: readonly string[],
): Promise<OriginState> {
  const url = await originUrl(path);
  return url === null ? { kind: "missing" } : listOrigin(path, url, refs);
}

type OriginEntry = {
  readonly url: string;
  readonly listedAt: number;
  readonly state: Promise<OriginState>;
};

/**
 * What origin listed for each repository, kept for `maxAgeMs` so that pages
 * read every few seconds do not ask origin over the network each time. An
 * entry answers for the origin URL it was listed from only, and reads that
 * come while a listing runs share it.
 */
export class OriginCache {
  private readonly entries = new Map<string, OriginEntry>();

  constructor(
    private readonly maxAgeMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** What origin at `url` listed for the repository at `path` within `maxAgeMs`, else what `list` answers now. */
  read(
    path: string,
    url: string,
    list: () => Promise<OriginState>,
  ): Promise<OriginState> {
    const entry = this.entries.get(path);
    if (entry?.url === url && this.now() - entry.listedAt < this.maxAgeMs) {
      return entry.state;
    }
    return this.refresh(path, url, list);
  }

  /** What `list` answers now, kept as the repository's latest listing. */
  refresh(
    path: string,
    url: string,
    list: () => Promise<OriginState>,
  ): Promise<OriginState> {
    const state = list();
    this.entries.set(path, { url, listedAt: this.now(), state });
    return state;
  }

  /** Drops the repository's listing, so that the next read asks origin. */
  forget(path: string): void {
    this.entries.delete(path);
  }
}

/** How long the pages reuse what origin listed. */
const ORIGIN_MAX_AGE_MS = 30_000;

const originCache = new OriginCache(ORIGIN_MAX_AGE_MS);

/**
 * Where a read of the repository takes origin's refs from: the listing of
 * the last 30 s (`recent`), or a new one (`fresh`) that the next reads reuse.
 */
export type OriginRead = "recent" | "fresh";

async function readOriginAs(
  path: string,
  read: OriginRead,
): Promise<OriginState> {
  const url = await originUrl(path);
  if (url === null) return { kind: "missing" };
  const list = () => listOrigin(path, url, ORIGIN_REFS);
  return read === "fresh"
    ? originCache.refresh(path, url, list)
    : originCache.read(path, url, list);
}

/** Drops what origin listed for the repository, after a publish changed it. */
export function forgetOrigin(path: string): void {
  originCache.forget(path);
}

/** The object origin holds at `ref`, peeled to a commit for a tag, if any. */
export function originObject(
  origin: OriginState,
  ref: string,
): string | undefined {
  return origin.kind === "reachable" ? origin.refs.get(ref) : undefined;
}

/** The `release/v<N>` numbers origin holds. */
function originReleaseNumbers(origin: OriginState): number[] {
  if (origin.kind !== "reachable") return [];
  return [...origin.refs.keys()].flatMap((ref) => {
    if (ref.endsWith(PEELED_SUFFIX)) return [];
    const number = releaseNumber(ref.replace(/^refs\/tags\//u, ""));
    return number === null ? [] : [number];
  });
}

/** Why the folder at `path` is not the root of a git work tree, or `null` when it is. */
export async function readWorkTreeRoot(path: string): Promise<Refusal | null> {
  const top = await runGit(path, ["rev-parse", "--show-toplevel"]);
  if (top.exitCode !== 0) {
    return notARepository(path, lastLine(top.stderr) || "git did not answer");
  }
  const [root, folder] = await Promise.all([
    realpath(top.stdout.trim()),
    realpath(path),
  ]);
  if (root !== folder) {
    return notARepository(path, `its work tree starts at ${root}`);
  }
  return null;
}

async function optionalOutput(
  path: string,
  args: readonly string[],
): Promise<string | null> {
  const output = await runGit(path, args);
  return output.exitCode === 0 ? output.stdout.trim() : null;
}

/**
 * The branch HEAD names, read from its full ref: `--short` answers
 * `heads/develop` once a tag or another ref is named `develop` too. `null`
 * when HEAD is detached or names a ref outside `refs/heads/`.
 */
async function readBranch(path: string): Promise<string | null> {
  const ref = await optionalOutput(path, ["symbolic-ref", "--quiet", "HEAD"]);
  return ref === null ? null : branchOfRef(ref);
}

/**
 * Reads what the module needs of the repository at `path`: its branch and
 * HEAD, its versions and environment branches, and what origin holds, as
 * `origin` says to take it. Writes nothing.
 */
export async function readRepository(
  path: string,
  origin: OriginRead,
): Promise<RepositoryRead> {
  const refusal = await readWorkTreeRoot(path);
  if (refusal) return { kind: "refused", refusal };
  const [branch, head, emptyTree, local, localEnvironments, originState] =
    await Promise.all([
      readBranch(path),
      optionalOutput(path, [
        "rev-parse",
        "--quiet",
        "--verify",
        "HEAD^{commit}",
      ]),
      git(path, ["hash-object", "-t", "tree", "--stdin"]),
      readReleases(path),
      readLocalEnvironments(path),
      readOriginAs(path, origin),
    ]);
  return {
    kind: "read",
    snapshot: {
      path,
      branch,
      head,
      emptyTree: emptyTree.trim(),
      releases: local.releases,
      highestReleaseNumber: Math.max(
        local.highest,
        ...originReleaseNumbers(originState),
      ),
      localEnvironments,
      origin: originState,
    },
  };
}
