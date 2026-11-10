import assert from "node:assert/strict";
import { connectProject, withMockCloud } from "../helpers/connection";
import { withProjectModules } from "../helpers/project";
import {
  FREE_REDIS_CATALOG,
  readBannerRoute,
  readCards,
  readRows,
} from "../helpers/resources";

describe("Resources page on a plan Cloud refuses", () => {
  const cloud = withMockCloud();
  withProjectModules();

  async function connectOnFree(): Promise<void> {
    await connectProject(cloud());
    cloud().setTier("free");
    cloud().setCatalog(FREE_REDIS_CATALOG);
  }

  it("tells the publish form the dependency is refused, not created before the build", async () => {
    await connectOnFree();

    const note = await readBannerRoute("/publish-note", "production");

    assert.equal(
      note?.title,
      "This version needs a dependency your plan refuses: Redis",
    );
    assert.equal(
      note?.description,
      "Detected from @antelopejs/redis in antelope.config.ts. The plan of production refuses it, so publishing does not create it.",
    );
  });

  it("warns that the dependencies cannot be created instead of promising them", async () => {
    await connectOnFree();

    const banner = await readBannerRoute("/banner", "production");

    assert.equal(
      banner?.title,
      "1 dependency on production can't be created on your plan",
    );
    assert.equal(banner?.tone, "warning");
  });

  it("shows a refused database as refused, on its card and in the derived modules", async () => {
    await connectOnFree();

    const cards = await readCards("production");
    const rows = await readRows("/derived", "production");

    assert.deepEqual(
      cards.map(({ title, state }) => [title, state]),
      [["Redis", "Refused by your plan"]],
    );
    assert.equal(
      rows.find(({ label }) => label === "@antelopejs/redis")?.value,
      "Redis refused by your plan",
    );
  });
});
