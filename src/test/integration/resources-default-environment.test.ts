import assert from "node:assert/strict";
import { z } from "zod";
import { ownerToken, readJson } from "../helpers/api";

const RESOURCES_PAGE = "/modules/antelope-cloud/resources";

const validationSchema = z
  .object({
    requiredQueryParams: z.array(z.string()).optional(),
    redirectTo: z.string().optional(),
  })
  .optional();

/** How the dashboard treats the Resources page opened without `?environment`, as the DMS registered it. */
async function resourcesValidation(): Promise<
  z.infer<typeof validationSchema>
> {
  const layout = await readJson(
    "/dms/sitelayout",
    z.object({
      siteLayout: z.object({
        pages: z.record(z.object({ validation: validationSchema })),
      }),
    }),
    await ownerToken(),
  );
  return layout.siteLayout.pages[RESOURCES_PAGE]?.validation;
}

describe("Resources page opened without an environment", () => {
  it("is sent to Production's resources, which every project has, instead of blocks that read nothing", async () => {
    assert.deepEqual(await resourcesValidation(), {
      requiredQueryParams: ["environment"],
      redirectTo: `${RESOURCES_PAGE}?environment=production`,
    });
  });
});
