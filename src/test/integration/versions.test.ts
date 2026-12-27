import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pageRoutePath } from "@antelopejs/interface-dms/page";
import { z } from "zod";
import { callApi, ownerToken, readJson } from "../helpers/api";
import { englishText } from "../helpers/locale";
import { PUBLISH_REQUEST, publishAndWait } from "../helpers/publishing";
import {
  commitAll,
  git,
  newRepository,
  pushFromAnotherClone,
  refObject,
  REPOSITORY_AUTHOR,
  type TestRepository,
  writeFiles,
} from "../helpers/repository";

const TIMEOUT_MS = 30_000;
const LIST_PATH = pageRoutePath("/modules/antelope-cloud/versions", "/list");
const OWNER = { name: "Test Owner", email: "owner@test.local" };

function versionRoute(number: number | string, route: string): string {
  return pageRoutePath(`/modules/antelope-cloud/version/${number}`, route);
}

const versionSchema = z.object({
  number: z.number(),
  tag: z.string(),
  name: z.string(),
  commit: z.string(),
  message: z.string(),
  author: z.object({ name: z.string(), email: z.string() }),
  publishedAt: z.string(),
  environments: z.array(z.string()),
  shortCommit: z.string().optional(),
  authorName: z.string().optional(),
});

const listSchema = z.object({
  results: z.array(versionSchema),
  total: z.number(),
});

const detailSchema = versionSchema.extend({
  releaseNotes: z.string(),
  previous: z
    .object({ number: z.number(), tag: z.string(), name: z.string() })
    .nullable(),
  files: z.array(
    z.object({
      kind: z.string(),
      path: z.string(),
      additions: z.number().nullable(),
      deletions: z.number().nullable(),
    }),
  ),
  commits: z.array(
    z.object({
      sha: z.string(),
      subject: z.string(),
      author: z.string(),
      date: z.string(),
    }),
  ),
});

const itemsSchema = z.object({
  items: z.array(
    z.object({
      label: z.string(),
      value: z.string().optional(),
      to: z.string().optional(),
    }),
  ),
});

let repository: TestRepository;
let first: string;
let second: string;

/** Publishes two versions, then adds a lightweight `release/v9` tag on the first. */
async function publishTwoVersions(): Promise<void> {
  repository = await newRepository();
  await writeFiles(repository.path, {
    "pages/orders.ts": "orders\n",
    "pages/legacy.ts": "legacy\n",
  });
  await publishAndWait({
    ...PUBLISH_REQUEST,
    message: "Start the shop",
    versionName: "",
    releaseNotes: "",
  });
  first = await git(repository.path, "rev-parse", "HEAD");
  await writeFiles(repository.path, { "pages/orders.ts": "orders\nquotes\n" });
  await commitAll(repository.path, "Add quotes to orders");
  await writeFiles(repository.path, { "pages/quotes.ts": "quotes\n" });
  await git(repository.path, "rm", "--quiet", "pages/legacy.ts");
  await publishAndWait();
  second = await git(repository.path, "rev-parse", "HEAD");
  await git(repository.path, "tag", "release/v9", first);
}

describe("Versions", function () {
  this.timeout(TIMEOUT_MS);

  beforeEach(publishTwoVersions);

  it("lists the annotated release tags newest first, with the environments on each", async () => {
    const { results, total } = await readJson(
      LIST_PATH,
      listSchema,
      await ownerToken(),
    );

    assert.equal(total, 2);
    assert.deepEqual(
      results.map(({ publishedAt, ...version }) => ({
        ...version,
        published: !Number.isNaN(Date.parse(publishedAt)),
      })),
      [
        {
          number: 2,
          tag: "release/v2",
          name: "v2.16 · Quote requests",
          commit: second,
          message: "Add quote request detail page",
          author: OWNER,
          environments: ["preview"],
          shortCommit: second.slice(0, 7),
          authorName: OWNER.name,
          published: true,
        },
        {
          number: 1,
          tag: "release/v1",
          name: "Version 1",
          commit: first,
          message: "Start the shop",
          author: OWNER,
          environments: [],
          shortCommit: first.slice(0, 7),
          authorName: OWNER.name,
          published: true,
        },
      ],
    );
  });
});

describe("Version details", function () {
  this.timeout(TIMEOUT_MS);

  beforeEach(publishTwoVersions);

  it("details a version with its notes, the version before it, and the files and commits since that one", async () => {
    const detail = await readJson(
      versionRoute(2, "/details"),
      detailSchema,
      await ownerToken(),
    );

    assert.equal(
      detail.releaseNotes,
      "Sales reps review quotes.\n\n# Kept as written",
    );
    assert.deepEqual(detail.previous, {
      number: 1,
      tag: "release/v1",
      name: "Version 1",
    });
    assert.deepEqual(detail.files, [
      { kind: "deleted", path: "pages/legacy.ts", additions: 0, deletions: 1 },
      { kind: "modified", path: "pages/orders.ts", additions: 1, deletions: 0 },
      { kind: "added", path: "pages/quotes.ts", additions: 1, deletions: 0 },
    ]);
    assert.deepEqual(
      detail.commits.map(({ subject, author }) => [subject, author]),
      [
        ["Add quote request detail page", OWNER.name],
        ["Add quotes to orders", REPOSITORY_AUTHOR.name],
      ],
    );
    assert.deepEqual(detail.environments, ["preview"]);
  });

  it("details the first version against the empty tree", async () => {
    const detail = await readJson(
      versionRoute(1, "/details"),
      detailSchema,
      await ownerToken(),
    );

    assert.equal(detail.previous, null);
    assert.deepEqual(
      detail.files.map(({ kind, path }) => [kind, path]),
      [
        ["added", "pages/legacy.ts"],
        ["added", "pages/orders.ts"],
      ],
    );
    assert.deepEqual(
      detail.commits.map(({ sha }) => sha),
      [first],
    );
  });

  it("feeds the version page's details and environments blocks", async () => {
    const token = await ownerToken();
    const facts = await readJson(versionRoute(2, "/facts"), itemsSchema, token);
    const environments = await readJson(
      versionRoute(2, "/environments"),
      itemsSchema,
      token,
    );

    assert.deepEqual(
      facts.items
        .filter(({ label }) => label !== "Published")
        .map(({ label, value, to }) => [label, value, to]),
      [
        ["Tag", "release/v2", undefined],
        ["Commit", second.slice(0, 7), undefined],
        ["Message", "Add quote request detail page", undefined],
        ["Author", OWNER.name, undefined],
        [
          "Previous",
          "Version 1 · release/v1",
          "/modules/antelope-cloud/version/1",
        ],
      ],
    );
    assert.deepEqual(environments.items, [
      { label: "preview", value: "env/preview" },
    ]);
  });

  it("answers 404 for a version that has no annotated tag, or that is not a number", async () => {
    const token = await ownerToken();
    const answers = await Promise.all(
      [versionRoute(9, "/details"), versionRoute("abc", "/facts")].map(
        async (path) => {
          const response = await callApi(path, token);
          const { message } = z
            .object({ message: z.string() })
            .parse(await response.json());
          return [response.status, englishText(message)];
        },
      ),
    );

    const refused = [404, "This repository has published no such version."];
    assert.deepEqual(answers, [refused, refused]);
  });
});

describe("Version details of a signed commit", function () {
  this.timeout(TIMEOUT_MS);

  it("names the commit by its id alone when git is set to show signatures", async () => {
    repository = await newRepository();
    const key = join(repository.path, ".git", "signing-key");
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", key]);
    for (const [name, value] of [
      ["gpg.format", "ssh"],
      ["user.signingKey", key],
      ["commit.gpgSign", "true"],
      ["log.showSignature", "true"],
    ] as const) {
      await git(repository.path, "config", name, value);
    }
    await writeFiles(repository.path, { "pages/orders.ts": "orders\n" });
    await publishAndWait();

    const { commits } = await readJson(
      versionRoute(1, "/details"),
      detailSchema,
      await ownerToken(),
    );

    assert.deepEqual(
      commits.map(({ sha }) => sha),
      [await git(repository.path, "rev-parse", "HEAD")],
    );
  });
});

/**
 * Publishes v1, has the push of v2 refused because origin moved, then pulls
 * origin's commit and publishes v3. Origin holds v1 and v3; v2 stays local.
 */
async function publishPastARefusedVersion(): Promise<void> {
  repository = await newRepository();
  await writeFiles(repository.path, { "pages/orders.ts": "orders\n" });
  await publishAndWait({ ...PUBLISH_REQUEST, versionName: "" });
  await pushFromAnotherClone(repository);
  await writeFiles(repository.path, { "pages/quotes.ts": "quotes\n" });
  const refused = await publishAndWait();
  assert.equal(refused.failure?.step, "push");
  await git(
    repository.path,
    "pull",
    "--quiet",
    "--no-rebase",
    "--no-edit",
    "origin",
    "develop",
  );
  const published = await publishAndWait({
    ...PUBLISH_REQUEST,
    versionName: "",
  });
  assert.equal(published.status, "succeeded");
}

describe("Versions after a refused push", function () {
  this.timeout(TIMEOUT_MS);

  beforeEach(publishPastARefusedVersion);

  it("lists only the versions whose tag origin holds", async () => {
    const { results, total } = await readJson(
      LIST_PATH,
      listSchema,
      await ownerToken(),
    );

    assert.deepEqual(
      results.map(({ tag }) => tag),
      ["release/v3", "release/v1"],
    );
    assert.equal(total, 2);
  });

  it("details a version against the version before it that origin holds", async () => {
    const detail = await readJson(
      versionRoute(3, "/details"),
      detailSchema,
      await ownerToken(),
    );

    assert.deepEqual(detail.previous, {
      number: 1,
      tag: "release/v1",
      name: "Version 1",
    });
    assert.deepEqual(
      detail.files.map(({ kind, path }) => [kind, path]),
      [
        ["added", "elsewhere.txt"],
        ["added", "pages/quotes.ts"],
      ],
    );
    assert.deepEqual(
      detail.commits
        .map(({ subject }) => subject.replace(/^Merge branch .*/u, "Merge"))
        .sort(),
      ["Add quote request detail page", "Merge", "Pushed from another machine"],
    );
  });

  it("answers 404 for a version whose tag origin does not hold", async () => {
    const token = await ownerToken();
    const statuses = await Promise.all(
      ["/details", "/facts", "/release-notes", "/environments"].map(
        async (route) => (await callApi(versionRoute(2, route), token)).status,
      ),
    );

    assert.deepEqual(statuses, [404, 404, 404, 404]);
  });

  it("keeps the refused version's tag off origin when git is set to push tags along", async () => {
    await git(repository.path, "config", "push.followTags", "true");
    await writeFiles(repository.path, { "pages/orders.ts": "orders v4\n" });

    const job = await publishAndWait();

    assert.deepEqual(
      [job.status, job.version.tag],
      ["succeeded", "release/v4"],
    );
    assert.equal(
      await refObject(repository.origin, "refs/tags/release/v2"),
      null,
    );
  });

  it("lists every version of the repository while origin does not answer", async () => {
    await git(
      repository.path,
      "remote",
      "set-url",
      "origin",
      `${repository.origin}-gone`,
    );

    const { results } = await readJson(
      LIST_PATH,
      listSchema,
      await ownerToken(),
    );

    assert.deepEqual(
      results.map(({ tag }) => tag),
      ["release/v3", "release/v2", "release/v1"],
    );
  });
});
