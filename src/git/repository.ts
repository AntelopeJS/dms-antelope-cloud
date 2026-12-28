import { createHash } from "node:crypto";
import { access, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { firstErrorLine, git, redactCredentials, runGit } from "./command";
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

/** The work tree of a repository, at the folder that is its root. */
export type WorkTree = {
  readonly path: string;
  /** The file git keeps the user's index in, which exists once something was staged. */
  readonly index: string;
  /** The commit HEAD points to, `null` on a branch with no commit yet. */
  readonly head: string | null;
  /** Whether a merge was started and its commit not made yet. */
  readonly isMerging: boolean;
  /** The id of the empty tree in this repository's hash. */
  readonly emptyTree: string;
};

/** What the module reads of the repository before it shows or publishes anything. */
export type RepositorySnapshot = WorkTree & {
  /** The branch HEAD names, `null` when HEAD is detached. */
  readonly branch: string | null;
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

const REF_FIELDS = [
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
const ANNOTATED = "tag";
const COMMIT = "commit";
const PEELED_SUFFIX = "^{}";
/** The refs of origin the module reads: its branches and its version tags. */
const ORIGIN_REFS = ["refs/heads/*", "refs/tags/release/*"];
const EMAIL_BRACKETS = /^<|>$/gu;
const EMPTY_TREE_OBJECT = "tree 0\0";
const SHA256 = "sha256";
const WORK_TREE_OUTPUT =
  /^(.+?)\n(.+?)\n(.+?)\n(.+?)\n(?:([\da-f]{40,64})\n)?$/su;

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

type LocalRefs = Pick<
  RepositorySnapshot,
  "releases" | "highestReleaseNumber" | "localEnvironments"
>;

async function readLocalRefs(path: string): Promise<LocalRefs> {
  const output = await git(path, [
    "for-each-ref",
    `--format=${REF_FIELDS.join("%00")}%00`,
    "refs/tags/release/",
    "refs/heads/env/",
  ]);
  const records = parseRecords(output, REF_FIELDS.length);
  const localEnvironments = new Map<string, string>();
  for (const [name = "", object = ""] of records) {
    const environment = environmentOfBranch(name);
    if (environment !== null) localEnvironments.set(environment, object);
  }
  return {
    releases: records
      .map(parseRelease)
      .filter((release) => release !== null)
      .sort((a, b) => b.number - a.number),
    highestReleaseNumber: Math.max(
      0,
      ...records.map(([name = ""]) => releaseNumber(name) ?? 0),
    ),
    localEnvironments,
  };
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
      reason: redactCredentials(firstErrorLine(listing.stderr)),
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

/** How long a page waits for a listing of origin, counted from its start. */
const PAGE_WAIT_MS = 10_000;

type OriginEntry = {
  readonly url: string;
  readonly listedAt: number;
  readonly state: Promise<OriginState>;
  answeredAt?: number;
};

/**
 * What origin listed for each repository, kept for `maxAgeMs` after origin
 * answered so that pages read every few seconds do not ask origin over the
 * network each time. An entry answers for the origin URL it was listed from
 * only, and reads that come while a listing runs share it, whatever its age.
 * A listing origin did not answer is dropped once it ends.
 */
export class OriginCache {
  private readonly entries = new Map<string, OriginEntry>();

  constructor(
    private readonly maxAgeMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * What origin at `url` answered for the repository at `path` within
   * `maxAgeMs`, or the listing that still runs, else what `list` answers now.
   * Once the listing has run for 10 s, it answers that origin did not answer,
   * and the listing goes on for the next read.
   */
  read(
    path: string,
    url: string,
    list: () => Promise<OriginState>,
  ): Promise<OriginState> {
    const entry = this.entries.get(path);
    const { listedAt, state } =
      entry?.url === url &&
      (entry.answeredAt === undefined ||
        this.now() - entry.answeredAt < this.maxAgeMs)
        ? entry
        : { listedAt: this.now(), state: this.refresh(path, url, list) };
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<OriginState>((answer) => {
      timer = setTimeout(
        answer,
        Math.max(0, listedAt + PAGE_WAIT_MS - this.now()),
        {
          kind: "unreachable",
          url: redactCredentials(url),
          reason: `the page waited ${PAGE_WAIT_MS / 1_000} s`,
        },
      );
    });
    return Promise.race([state, late]).finally(() => clearTimeout(timer));
  }

  /** What `list` answers now, kept as the repository's latest listing when origin answers. */
  refresh(
    path: string,
    url: string,
    list: () => Promise<OriginState>,
  ): Promise<OriginState> {
    const state = list();
    const entry: OriginEntry = { url, listedAt: this.now(), state };
    this.entries.set(path, entry);
    const drop = (): void => {
      if (this.entries.get(path) === entry) this.forget(path);
    };
    void state.then(({ kind }) => {
      if (kind === "unreachable") drop();
      else entry.answeredAt = this.now();
    }, drop);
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

type WorkTreeRead =
  | { readonly kind: "refused"; readonly refusal: Refusal }
  | { readonly kind: "read"; readonly workTree: WorkTree };

/**
 * Reads the work tree whose root is the folder at `path`. A git older than
 * 2.25 knows only sha1 and prints `--show-object-format` back.
 */
export async function readWorkTree(path: string): Promise<WorkTreeRead> {
  const { stdout, stderr } = await runGit(path, [
    "rev-parse",
    "--show-object-format",
    "--git-path",
    "index",
    "--git-path",
    "MERGE_HEAD",
    "--show-toplevel",
    "--quiet",
    "--verify",
    "HEAD^{commit}",
  ]);
  const [, hash, index, mergeHead, top, head] =
    WORK_TREE_OUTPUT.exec(stdout) ?? [];
  if (!index || !mergeHead || !top) {
    const reason = firstErrorLine(stderr) || "git did not answer";
    return { kind: "refused", refusal: notARepository(path, reason) };
  }
  const [root, folder] = await Promise.all([realpath(top), realpath(path)]);
  if (root !== folder) {
    const reason = `its work tree starts at ${root}`;
    return { kind: "refused", refusal: notARepository(path, reason) };
  }
  return {
    kind: "read",
    workTree: {
      path,
      index: resolve(path, index),
      head: head ?? null,
      isMerging: await access(resolve(path, mergeHead)).then(
        () => true,
        () => false,
      ),
      emptyTree: createHash(hash === SHA256 ? SHA256 : "sha1")
        .update(EMPTY_TREE_OBJECT)
        .digest("hex"),
    },
  };
}

/**
 * The branch HEAD names, read from its full ref: `--short` answers
 * `heads/develop` once a tag or another ref is named `develop` too. `null`
 * when HEAD is detached or names a ref outside `refs/heads/`.
 */
async function readBranch(path: string): Promise<string | null> {
  const ref = await runGit(path, ["symbolic-ref", "--quiet", "HEAD"]);
  return ref.exitCode === 0 ? branchOfRef(ref.stdout.trim()) : null;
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
  const read = await readWorkTree(path);
  if (read.kind === "refused") return read;
  const [branch, local, originState] = await Promise.all([
    readBranch(path),
    readLocalRefs(path),
    readOriginAs(path, origin),
  ]);
  return {
    kind: "read",
    snapshot: {
      ...read.workTree,
      ...local,
      branch,
      highestReleaseNumber: Math.max(
        local.highestReleaseNumber,
        ...originReleaseNumbers(originState),
      ),
      origin: originState,
    },
  };
}
