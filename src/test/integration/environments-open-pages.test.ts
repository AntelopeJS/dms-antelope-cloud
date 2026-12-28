import assert from "node:assert/strict";
import {
  SubscribeMessage,
  type UnsubscribeMessage,
} from "@antelopejs/interface-dms/realtime";
import { pageRoutePath } from "@antelopejs/interface-dms/page";
import { callApi, ownerToken } from "../helpers/api";
import { connectProject, withMockCloud } from "../helpers/connection";
import { postTo } from "../helpers/pages";

const TOPICS = /"realtimeTopic":(?:"[^"]+"|\[[^\]]*\])/gu;
const TOPIC_NAME = /antelope-cloud\.[a-z]+/gu;

/** The topics each block of a page reads its route again on, one list per block. */
async function topicsOfBlocks(page: string): Promise<string[][]> {
  const response = await callApi(
    pageRoutePath(`/modules/antelope-cloud/${page}`, "/pagelayout"),
    await ownerToken(),
  );
  const blocks = (await response.text()).match(TOPICS) ?? [];
  return blocks.map((block) => block.match(TOPIC_NAME) ?? []);
}

describe("Pages open while an environment is created or deleted", () => {
  const cloud = withMockCloud();
  let unsubscribes: UnsubscribeMessage[] = [];

  afterEach(() => {
    for (const unsubscribe of unsubscribes) unsubscribe();
    unsubscribes = [];
  });

  for (const page of ["overview", "environments", "resources", "variables"]) {
    it(`has every live block of the ${page} page read the project again`, async () => {
      await connectProject(cloud());
      const blocks = await topicsOfBlocks(page);
      const announced = new Set<string>();
      unsubscribes = [...new Set(blocks.flat())].map((topic) =>
        SubscribeMessage(topic, () => announced.add(topic)),
      );
      const missed = (): string[][] =>
        blocks.filter((topics) => !topics.some((one) => announced.has(one)));

      await postTo("environments", "/create", { name: "QA" });
      const missedCreation = missed();
      announced.clear();
      await postTo("environments", "/delete?environment=env-preview");

      assert.ok(blocks.length > 0);
      assert.deepEqual([missedCreation, missed()], [[], []]);
    });
  }
});
