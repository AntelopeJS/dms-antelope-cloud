import assert from "node:assert/strict";
import { z } from "zod";
import { ownerToken, readJson } from "../helpers/api";

const resourcesEntrySchema = z.object({
  siteLayoutTree: z.object({
    children: z.object({
      modules: z.object({
        children: z.object({
          "antelope-cloud": z.object({
            children: z.object({
              cloud: z.object({
                children: z.object({
                  resources: z.object({
                    fullSlug: z.string(),
                    query: z.record(z.string()).optional(),
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
    }),
  }),
});

describe("Resources page in the sidebar", () => {
  it("opens on Production's resources, which every project has, so its blocks have an environment to read", async () => {
    const layout = await readJson(
      "/dms/sitelayout",
      resourcesEntrySchema,
      await ownerToken(),
    );
    const entry =
      layout.siteLayoutTree.children.modules.children["antelope-cloud"].children
        .cloud.children.resources;

    assert.deepEqual(entry, {
      fullSlug: "/modules/antelope-cloud/resources",
      query: { environment: "production" },
    });
  });
});
