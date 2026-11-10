import assert from "node:assert/strict";
import { ownerToken } from "../helpers/api";
import { readModuleSidebar, type SidebarPage } from "../helpers/navigation";

const MODULE_URL = "/modules/antelope-cloud";

function page(label: string, slug: string): SidebarPage {
  return { label, slug: `${MODULE_URL}/${slug}` };
}

describe("module navigation", () => {
  it("lists the mockup's groups and pages in order under /modules/antelope-cloud", async () => {
    const sidebar = await readModuleSidebar(await ownerToken());

    assert.deepEqual(sidebar, [
      {
        label: "Release",
        pages: [
          page("Overview", "overview"),
          page("Unpublished changes", "changes"),
          page("Versions", "versions"),
        ],
      },
      {
        label: "Environments",
        pages: [
          page("Environments", "environments"),
          page("Deployments", "deployments"),
        ],
      },
      {
        label: "Antelope Cloud",
        pages: [
          page("Resources", "resources"),
          page("Variables", "variables"),
          page("Logs", "logs"),
          page("Connection", "connection"),
        ],
      },
      { label: "Onboarding", pages: [page("First-run setup", "setup")] },
      { label: "Shell", pages: [page("Shell integrations", "integrations")] },
    ]);
  });
});
