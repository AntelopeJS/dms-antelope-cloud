import assert from "node:assert/strict";
import { pageRoutePath } from "@antelopejs/interface-dms/page";
import { callApi, memberToken } from "../helpers/api";
import { PUBLISH_PATH, SUMMARY_PATH } from "../helpers/publishing";

const TIMEOUT_MS = 20_000;

/** The read routes of Publishing, each of which only the platform owner may call. */
const READ_ROUTES = {
  "changes/summary": SUMMARY_PATH,
  "changes/publish": PUBLISH_PATH,
  "versions/list": pageRoutePath("/modules/antelope-cloud/versions", "/list"),
  "version/:n/details": pageRoutePath(
    "/modules/antelope-cloud/version/1",
    "/details",
  ),
};

describe("Publishing routes", function () {
  this.timeout(TIMEOUT_MS);

  for (const [name, path] of Object.entries(READ_ROUTES)) {
    it(`answer GET ${name} with 401 to an anonymous caller and 403 to a member`, async () => {
      const statuses = [
        (await callApi(path)).status,
        (await callApi(path, await memberToken())).status,
      ];

      assert.deepEqual(statuses, [401, 403]);
    });
  }
});
