import assert from "node:assert/strict";
import { callApi, ownerTokenFor } from "../helpers/api";
import { postTo, routePath } from "../helpers/pages";
import {
  APP,
  apply,
  DASHBOARD,
  lacksOnThePlan,
  productionServices,
  secretOf,
  writesOf,
  withEmptyProduction,
} from "../helpers/managed-production";

const SHARED = ["DMS_BOOTSTRAP_SECRET", "DMS_HTML_RENDER_SECRET"];
const VARIABLE_WRITE = /^PUT .*\/variables\//;

describe("First-run setup applied twice at once on a managed project whose Production is empty", () => {
  const cloud = withEmptyProduction();

  it("makes the second apply wait for the first: one app, one dashboard, one database, and the same shared secrets on both", async () => {
    const [first, second] = await Promise.all([
      postTo("setup", "/apply"),
      postTo("setup", "/apply"),
    ]);

    assert.deepEqual([first.status, second.status], [200, 200]);
    assert.deepEqual(
      productionServices(cloud()).map(([, service]) => service),
      ["app", "dashboard", "mongodb"],
    );
    for (const key of SHARED) {
      const value = secretOf(cloud(), APP, key);
      assert.match(value ?? "", /^[0-9a-f]{64}$/, key);
      assert.equal(secretOf(cloud(), DASHBOARD, key), value, key);
    }
    assert.deepEqual(await lacksOnThePlan(), []);
  });

  it("makes the apply of another workspace of the DMS wait too, since both fill the one project", async () => {
    const other = await ownerTokenFor("another-workspace");

    const [first, second] = await Promise.all([
      postTo("setup", "/apply"),
      callApi(routePath("setup", "/apply"), other, {}),
    ]);
    const answers = await Promise.all([first.json(), second.json()]);

    assert.deepEqual([first.status, second.status], [200, 200]);
    assert.doesNotMatch(JSON.stringify(answers), /"failed"/);
    assert.deepEqual(
      productionServices(cloud()).map(([, service]) => service),
      ["app", "dashboard", "mongodb"],
    );
  });

  it("writes each service, volume, database and variable once, the second apply finding all of it", async () => {
    await Promise.all([postTo("setup", "/apply"), postTo("setup", "/apply")]);

    const writes = writesOf(cloud());
    const variables = cloud().requests.filter((request) =>
      VARIABLE_WRITE.test(request),
    );
    assert.equal(writes.filter((write) => write === "service").length, 2);
    assert.equal(writes.filter((write) => write === "volume").length, 1);
    assert.equal(writes.filter((write) => write === "resources").length, 1);
    assert.deepEqual(variables, [...new Set(variables)]);
  });

  it("answers the apply that waited with everything found, and no failure to either", async () => {
    const answers = await Promise.all([apply(), apply()]);

    assert.deepEqual(
      answers.map(({ warning }) => warning),
      [undefined, undefined],
    );
    const created = answers
      .map(
        ({ checklist }) =>
          checklist.filter(({ outcome }) => outcome === "created").length,
      )
      .sort((left, right) => left - right);
    assert.equal(created[0], 0);
    assert.ok(created[1] > 0);
  });
});
