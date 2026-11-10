import assert from "node:assert/strict";
import { projectModulesOf } from "../../resources/modules";

function packageSource(name: string) {
  return { type: "package", package: name, version: "^1.0.0" } as const;
}

describe("modules of the running project", () => {
  it("lists the packages of the enabled modules, sorted and once each", () => {
    const modules = projectModulesOf({
      redis: { source: packageSource("@antelopejs/redis") },
      mongodb: { source: packageSource("@antelopejs/mongodb") },
      "mongodb-replica": { source: packageSource("@antelopejs/mongodb") },
    });

    assert.deepEqual(modules.packages, [
      "@antelopejs/mongodb",
      "@antelopejs/redis",
    ]);
  });

  it("keeps a local or git module out of the packages and lists it as running inside the app", () => {
    const modules = projectModulesOf({
      shop: { source: { type: "local", path: "." } },
      mongodb: { source: packageSource("@antelopejs/mongodb") },
      billing: {
        source: { type: "git", remote: "https://example.test/billing.git" },
      },
    });

    assert.deepEqual(modules.packages, ["@antelopejs/mongodb"]);
    assert.deepEqual(modules.inApp, ["billing", "shop"]);
  });

  it("leaves a disabled module out of both lists", () => {
    const modules = projectModulesOf({
      redis: { source: packageSource("@antelopejs/redis"), disabled: true },
      shop: { source: { type: "local", path: "." }, disabled: true },
    });

    assert.deepEqual(modules, { packages: [], inApp: [] });
  });
});
