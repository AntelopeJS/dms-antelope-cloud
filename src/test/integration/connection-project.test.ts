import assert from "node:assert/strict";
import { z } from "zod";
import {
  actionTargets,
  connectionPath,
  postRoute,
  readBanner,
  readItems,
  readParsed,
  readState,
  signIn,
  titleOf,
  withMockCloud,
} from "../helpers/connection";
import {
  GITHUB_REPOSITORY,
  newGitHubRepository,
  WORK_BRANCH,
} from "../helpers/repository";

const dialogSchema = z.object({
  title: z.string(),
  blocked: z.boolean().optional(),
  fields: z
    .array(
      z.object({
        id: z.string(),
        component: z.object({
          options: z.object({
            items: z.array(z.object({ label: z.string(), value: z.string() })),
          }),
        }),
      }),
    )
    .optional(),
});

describe("Connection page project", () => {
  const cloud = withMockCloud();

  it("lists the workspace's projects in the dialog and stores the one chosen", async () => {
    await signIn(cloud());

    const dialog = await readParsed("/project-dialog", dialogSchema);
    const choose = await postRoute("/project", { projectId: "prj-acme-shop" });

    assert.deepEqual(
      dialog.fields?.map(({ id, component }) => [id, component.options.items]),
      [["projectId", [{ label: "acme-shop", value: "prj-acme-shop" }]]],
    );
    assert.equal(choose.status, 200);
    assert.deepEqual((await readItems("/workspace")).slice(1), [
      {
        label: "Project",
        value: "acme-shop",
        detail: "2 environments · 3 services",
      },
      {
        label: "Region",
        value: "eu-central",
        detail:
          "Set when the project was created. Data and services stay there.",
      },
    ]);
    assert.equal(await readBanner(), null);
    assert.ok(
      cloud().requests.includes("GET /api/cloud/projects/prj-acme-shop"),
    );
  });

  it("refuses a project the workspace does not have", async () => {
    await signIn(cloud());

    const choose = await postRoute("/project", { projectId: "prj-unknown" });

    assert.equal(choose.status, 422);
    assert.deepEqual((await readItems("/workspace"))[1], {
      label: "Project",
      value: "Not chosen",
      tone: "warning",
    });
  });

  it("blocks the dialog of a workspace without projects", async () => {
    await signIn(cloud());
    cloud().setProjects([]);

    const dialog = await readParsed("/project-dialog", dialogSchema);

    assert.deepEqual(dialog, {
      title: "This workspace has no project yet",
      blocked: true,
    });
  });

  it("disconnects the project and keeps the sign-in", async () => {
    await signIn(cloud());
    await postRoute("/project", { projectId: "prj-acme-shop" });
    const before = await readBanner("/disconnect-banner");

    const disconnect = await postRoute("/disconnect");

    assert.deepEqual(actionTargets(before), [
      ["Disconnect", connectionPath("/disconnect")],
    ]);
    assert.equal(disconnect.status, 200);
    assert.deepEqual(await readState(), { connected: true });
    assert.equal((await readItems("/workspace"))[1].value, "Not chosen");
    assert.equal(await readBanner("/disconnect-banner"), null);
    assert.equal(
      titleOf(await readBanner("/sign-out-banner")),
      "Sign out of AntelopeJS Cloud",
    );
  });

  it("forgets the workspace on sign-out", async () => {
    await signIn(cloud());

    const signOut = await postRoute("/sign-out");

    assert.equal(signOut.status, 200);
    assert.deepEqual(await readState(), { connected: false });
    assert.equal(
      titleOf(await readBanner()),
      "Not connected to AntelopeJS Cloud",
    );
    assert.deepEqual(await readItems("/account"), []);
    assert.equal(await readBanner("/sign-out-banner"), null);
  });

  it("names the origin and the branch of the repository the module publishes", async () => {
    await newGitHubRepository();

    const items = await readItems("/repository");

    assert.deepEqual(
      items.map(({ label, value, to }) => [label, value, to]),
      [
        [
          "Remote",
          GITHUB_REPOSITORY,
          `https://github.com/${GITHUB_REPOSITORY}`,
        ],
        ["Working branch", WORK_BRANCH, undefined],
      ],
    );
  });
});
