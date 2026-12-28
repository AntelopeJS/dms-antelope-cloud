import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import {
  connectProject,
  eventually,
  signIn,
  withMockCloud,
} from "../helpers/connection";
import { postTo, readRoute } from "../helpers/pages";
import { withProjectModules } from "../helpers/project";
import { newGitHubRepository } from "../helpers/repository";
import {
  readBannerRoute,
  readCards,
  readEnvironments,
  readGuard,
  readRows,
} from "../helpers/resources";
import { listRows, postVariables, readText } from "../helpers/variables";
import type { MockCloud } from "../mock-cloud";

const PROJECT = "GET /api/cloud/projects/prj-acme-shop";
const PRODUCTION_VARIABLES = `${PROJECT}/environments/env-production/variables`;
/** Time for requests sent together to reach the module, and to ask the mock for what they do not share. */
const ARRIVAL_MS = 500;
const POLL_MS = 20;
const ENVIRONMENTS = ["production", "preview"];

const itemsSchema = z.object({
  items: z.array(z.object({ label: z.string(), value: z.string() })),
});

function count(cloud: MockCloud, request: string): number {
  return cloud.requests.filter((one) => one === request).length;
}

/** Runs `load` with the project's answers held until every request it sends reached the mock. */
async function loadTogether<T>(
  cloud: MockCloud,
  load: () => Promise<T>,
): Promise<T> {
  const before = count(cloud, PROJECT);
  const release = cloud.holdAnswers((one) => one === PROJECT);
  const loads = load();
  await eventually(
    async () => count(cloud, PROJECT),
    (seen) => seen > before,
    POLL_MS,
  );
  await sleep(ARRIVAL_MS);
  release();
  return loads;
}

interface HeldAnswer {
  /** Waits until the mock decided the answer it holds. */
  decided(): Promise<void>;
  release(): void;
}

/** Holds the answer to the next `request` alone, once decided. */
function holdNext(cloud: MockCloud, request: string): HeldAnswer {
  let held = false;
  const release = cloud.holdAnswers((one) => {
    if (held || one !== request) return false;
    held = true;
    return true;
  });
  return {
    release,
    async decided() {
      await eventually(async () => held, Boolean, POLL_MS);
      assert.ok(held, `${request} is held`);
    },
  };
}

describe("Resources page blocks loaded together", () => {
  const cloud = withMockCloud();
  withProjectModules();

  it("reads the project once for the blocks that name no environment and once for each environment named, and answers each environment its own", async () => {
    await connectProject(cloud());
    const before = count(cloud(), PROJECT);

    const [, , ...named] = await loadTogether(cloud(), () =>
      Promise.all([
        readGuard(),
        readEnvironments(),
        ...ENVIRONMENTS.map(async (environment) => {
          const [limits] = await Promise.all([
            readRows("/limits", environment),
            readGuard(environment),
            readBannerRoute("/banner", environment),
            readCards(environment),
            readRows("/derived", environment),
          ]);
          return limits[0].value;
        }),
      ]),
    );

    assert.deepEqual(named, ENVIRONMENTS);
    assert.equal(count(cloud(), PROJECT) - before, 3);
  });
});

describe("Variables page blocks loaded together", () => {
  const cloud = withMockCloud();
  withProjectModules();

  it("reads the project once for the status, the environments and the list, and again for a later load", async () => {
    await connectProject(cloud());
    const before = count(cloud(), PROJECT);

    await loadTogether(cloud(), () =>
      Promise.all(["/status", "/environments", "/list"].map(readText)),
    );
    const together = count(cloud(), PROJECT) - before;
    await listRows();

    assert.deepEqual([together, count(cloud(), PROJECT) - before], [1, 2]);
  });

  it("lists a value set while an earlier read of the page still waits", async () => {
    await connectProject(cloud());
    const held = holdNext(cloud(), PRODUCTION_VARIABLES);
    const early = listRows();
    await held.decided();

    const saved = await postVariables(
      "/variables/s.svc-production-web.STRIPE_PUBLISHABLE_KEY/value",
      { value: "pk_live_next" },
    );
    const late = listRows();
    await sleep(ARRIVAL_MS);
    held.release();
    const values = (await Promise.all([early, late])).map(
      (rows) =>
        rows.find(
          ({ environmentName, key }) =>
            environmentName === "production" &&
            key === "STRIPE_PUBLISHABLE_KEY",
        )?.value,
    );

    assert.equal(saved.status, 200);
    assert.notEqual(values[0], "pk_live_next");
    assert.equal(values[1], "pk_live_next");
  });
});

describe("First-run setup page blocks loaded together", () => {
  const cloud = withMockCloud();
  withProjectModules();
  beforeEach(newGitHubRepository);

  async function readItems(route: "/steps" | "/plan") {
    return (await readRoute("setup", route, itemsSchema)).items;
  }

  it("reads the project once for the steps, the step banner and the plan", async () => {
    await connectProject(cloud());
    const before = count(cloud(), PROJECT);

    await loadTogether(cloud(), () =>
      Promise.all([
        readItems("/steps"),
        readRoute("setup", "/step", z.unknown()),
        readItems("/plan"),
      ]),
    );

    assert.equal(count(cloud(), PROJECT) - before, 1);
  });

  it("shows a new project planned while an earlier read of the page still waits", async () => {
    await signIn(cloud());
    await postTo("setup", "/plan/existing-project", {
      projectId: "prj-acme-shop",
    });
    const held = holdNext(cloud(), PROJECT);
    const early = readItems("/steps");
    await held.decided();

    const planned = await postTo("setup", "/plan/new-project", {
      slug: "acme-blog",
      region: "eu-central",
    });
    const plan = readItems("/plan");
    await sleep(ARRIVAL_MS);
    held.release();
    await early;

    assert.equal(planned.status, 200);
    assert.equal((await plan)[0].value, "acme-blog");
  });
});
