import assert from "node:assert/strict";
import { callApi, memberToken } from "../helpers/api";
import { withMockCloud } from "../helpers/connection";
import { type ModulePage, routePath } from "../helpers/pages";

const READ_ROUTES: [ModulePage, string][] = [
  ["environments", "/state"],
  ["environments", "/banner"],
  ["environments", "/rows"],
  ["environments", "/promote-dialog?environment=env-preview"],
  ["environments", "/new-dialog"],
  ["overview", "/state"],
  ["overview", "/ready"],
  ["overview", "/banner"],
  ["overview", "/summary"],
  ["overview", "/pipeline"],
  ["overview", "/hint"],
  ["overview", "/remote"],
  ["overview", "/repository"],
  ["setup", "/steps"],
  ["setup", "/step"],
  ["setup", "/state"],
  ["setup", "/plan"],
  ["setup", "/remote"],
  ["setup", "/repository"],
  ["setup", "/new-project-dialog"],
  ["setup", "/existing-project-dialog"],
  ["setup", "/stages-dialog"],
];

const WRITE_ROUTES: [ModulePage, string][] = [
  ["environments", "/promote?environment=env-preview"],
  ["environments", "/create"],
  ["environments", "/delete?environment=env-preview"],
  ["setup", "/plan/new-project"],
  ["setup", "/plan/existing-project"],
  ["setup", "/plan/stages"],
  ["setup", "/apply"],
];

describe("Environments, Overview and First-run setup access", () => {
  const cloud = withMockCloud();

  it("refuses an anonymous caller and a member on every route, and asks nothing of the cloud", async () => {
    const member = await memberToken();
    const statuses: [string, number, number][] = [];
    for (const [page, route] of READ_ROUTES) {
      const path = routePath(page, route);
      statuses.push([
        `GET ${page}${route}`,
        (await callApi(path)).status,
        (await callApi(path, member)).status,
      ]);
    }
    for (const [page, route] of WRITE_ROUTES) {
      const path = routePath(page, route);
      statuses.push([
        `POST ${page}${route}`,
        (await callApi(path, undefined, {})).status,
        (await callApi(path, member, {})).status,
      ]);
    }

    assert.deepEqual(
      statuses.filter(
        ([, anonymous, asMember]) => anonymous !== 401 || asMember !== 403,
      ),
      [],
    );
    assert.equal(statuses.length, READ_ROUTES.length + WRITE_ROUTES.length);
    assert.deepEqual(cloud().requests, []);
  });
});
