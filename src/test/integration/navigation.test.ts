import assert from "node:assert/strict";
import { ownerToken } from "../helpers/api";
import {
  readModuleSidebar,
  readRegisteredPages,
  type SidebarPage,
} from "../helpers/navigation";

const MODULE_URL = "/modules/antelope-cloud";

function page(label: string, icon: string, slug: string): SidebarPage {
  return { label, icon: `i-ph-${icon}`, slug: `${MODULE_URL}/${slug}` };
}

describe("module navigation", () => {
  it("lists the Release, Environments and AntelopeJS Cloud groups and their pages in order, with their icons, under /modules/antelope-cloud", async () => {
    const sidebar = await readModuleSidebar(await ownerToken());

    assert.equal(sidebar.label, "AntelopeJS Cloud");
    assert.equal(sidebar.icon, "i-ph-rocket-launch");
    assert.deepEqual(sidebar.groups, [
      {
        label: "Release",
        pages: [
          page("Overview", "squares-four", "overview"),
          page("Unpublished changes", "file-code", "changes"),
          page("Versions", "tag", "versions"),
        ],
      },
      {
        label: "Environments",
        pages: [
          page("Environments", "stack", "environments"),
          page("Deployments", "cloud-arrow-up", "deployments"),
        ],
      },
      {
        label: "AntelopeJS Cloud",
        pages: [
          page("Resources", "cube", "resources"),
          page("Variables", "key", "variables"),
          page("Logs", "terminal-window", "logs"),
          page("Connection", "plugs-connected", "connection"),
        ],
      },
    ]);
  });

  it("registers the first-run setup off the sidebar, as a page of the Overview", async () => {
    const pages = await readRegisteredPages(await ownerToken());

    assert.deepEqual(pages.get(`${MODULE_URL}/setup`), {
      displayName: "First-run setup",
      hidden: true,
      parentSlug: `${MODULE_URL}/overview`,
    });
  });

  it("registers no Shell integrations page", async () => {
    const pages = await readRegisteredPages(await ownerToken());

    assert.equal(pages.has(`${MODULE_URL}/integrations`), false);
  });
});
