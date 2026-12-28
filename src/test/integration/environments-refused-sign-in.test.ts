import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { SubscribeMessage } from "@antelopejs/interface-dms/realtime";
import { z } from "zod";
import { callApi, ownerToken } from "../helpers/api";
import {
  connectProject,
  eventually,
  postRoute,
  withMockCloud,
} from "../helpers/connection";
import { readRoute, routePath } from "../helpers/pages";
import { TEST_FOLLOW_INTERVAL_MS } from "../stack";

const ROWS = routePath("environments", "/rows");
const BANNER = routePath("environments", "/banner");
/** Long enough for the followers of an earlier suite's promotions to find the workspace signed out, and stop. */
const FOLLOWERS_STOP_MS = TEST_FOLLOW_INTERVAL_MS * 6;

const blockSchema = z.object({
  fetchUrl: z.string().optional(),
  source: z.object({ fetchUrl: z.string() }).optional(),
  realtimeTopic: z.union([
    z.string().transform((topic) => [topic]),
    z.array(z.string()),
  ]),
});

/** A JSON value, as the page layout route sends it. */
type LayoutNode =
  | string
  | number
  | boolean
  | null
  | LayoutNode[]
  | { [key: string]: LayoutNode };

const nodeSchema: z.ZodType<LayoutNode> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(nodeSchema),
    z.record(nodeSchema),
  ]),
);
const childrenSchema = z.union([z.array(nodeSchema), z.record(nodeSchema)]);

/** The topics the blocks under `node` that read `url` follow. */
function topicsOf(url: string, node: LayoutNode): string[] {
  const block = blockSchema.safeParse(node).data;
  if (block && (block.source?.fetchUrl ?? block.fetchUrl) === url) {
    return block.realtimeTopic;
  }
  const children = childrenSchema.safeParse(node).data ?? [];
  return Object.values(children).flatMap((child) => topicsOf(url, child));
}

async function followedBy(url: string): Promise<string[]> {
  const layout = await readRoute("environments", "/pagelayout", nodeSchema);
  const topics = topicsOf(url, layout);
  assert.notDeepEqual(topics, [], `the block of ${url} follows no topic`);
  return topics;
}

/** Counts the messages published on `topics` from now on. */
function counter(topics: string[]) {
  let count = 0;
  const stops = topics.map((topic) =>
    SubscribeMessage(topic, () => {
      count += 1;
    }),
  );
  return {
    count: () => count,
    stop: () => {
      for (const stop of stops) stop();
    },
  };
}

async function readRows(): Promise<Response> {
  return callApi(ROWS, await ownerToken());
}

describe("Environments page once AntelopeJS Cloud refuses the sign-in", () => {
  const cloud = withMockCloud();

  before(() => sleep(FOLLOWERS_STOP_MS));

  it("does not have its table read again by a refused read of its rows, which AntelopeJS Cloud would refuse again without end", async () => {
    await connectProject(cloud());
    const table = counter(await followedBy(ROWS));
    const banner = counter(await followedBy(BANNER));
    cloud().revokeTokens();

    await readRows();
    await eventually(async () => banner.count(), Boolean);
    table.stop();
    banner.stop();

    assert.deepEqual([table.count(), banner.count()], [0, 1]);
  });

  it("has its banner, which the table's error points to, read again after a refused read of its rows", async () => {
    await connectProject(cloud());
    const banner = counter(await followedBy(BANNER));
    cloud().revokeTokens();

    await readRows();
    const announcements = await eventually(async () => banner.count(), Boolean);
    banner.stop();

    assert.equal(announcements, 1);
  });

  it("has its table read again once another project is chosen", async () => {
    await connectProject(cloud());
    const table = counter(await followedBy(ROWS));

    await postRoute("/project", { projectId: "prj-acme-shop" });
    const announcements = await eventually(async () => table.count(), Boolean);
    table.stop();

    assert.equal(announcements, 1);
  });
});
