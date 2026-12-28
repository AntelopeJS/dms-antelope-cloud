import assert from "node:assert/strict";
import {
  SubscribeMessage,
  type UnsubscribeMessage,
} from "@antelopejs/interface-dms/realtime";
import { pageRoutePath } from "@antelopejs/interface-dms/page";
import { callApi, ownerToken } from "../helpers/api";
import { connectProject, withMockCloud } from "../helpers/connection";
import { postTo } from "../helpers/pages";

const PAGES = ["overview", "environments", "resources", "variables"];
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

  it("has every live block of the pages that show environments read the project again", async () => {
    await connectProject(cloud());
    const pages = await Promise.all(PAGES.map(topicsOfBlocks));
    const announced = new Set<string>();
    unsubscribes = [...new Set(pages.flat(2))].map((topic) =>
      SubscribeMessage(topic, () => announced.add(topic)),
    );
    const missed = () =>
      PAGES.map((page, index) => [
        page,
        pages[index].filter(
          (topics) => !topics.some((one) => announced.has(one)),
        ),
      ]);

    await postTo("environments", "/create", { name: "QA" });
    const missedCreation = missed();
    announced.clear();
    await postTo("environments", "/delete?environment=env-preview");

    const none = PAGES.map((page) => [page, []]);
    assert.ok(pages.every((blocks) => blocks.length > 0));
    assert.deepEqual([missedCreation, missed()], [none, none]);
  });
});
