import assert from "node:assert/strict";
import { test } from "node:test";
import { findLeaks } from "./check-leaks.mts";

function leakedHosts(content: string): [string, string][] {
  return findLeaks("example.md", content).map(({ rule, host }) => [rule, host]);
}

await test("a host with staging in its name fails, in a URL or bare", () => {
  assert.deepEqual(
    leakedHosts(
      "GET https://api-staging.example.test/health\nopen staging.example.com",
    ),
    [
      ["staging host", "api-staging.example.test"],
      ["staging host", "staging.example.com"],
    ],
  );
});

await test("a bare staging host fails whatever its domain ending", () => {
  assert.deepEqual(
    leakedHosts(
      "curl api-staging.acme.sh/health\napi-staging.acme.com.br\nacme-staging.fr\ndms.staging.antelope.ovh",
    ),
    [
      ["staging host", "api-staging.acme.sh"],
      ["staging host", "api-staging.acme.com.br"],
      ["staging host", "acme-staging.fr"],
      ["staging host", "dms.staging.antelope.ovh"],
    ],
  );
});

await test("staging as an environment name or in code passes", () => {
  assert.deepEqual(
    leakedHosts(
      [
        "git push origin env/staging",
        "Preview → Staging → Production",
        "environments.staging.branch",
        "return environments.staging.app;",
        "stagingLogger.info(message)",
        "stagingPattern.test(branch)",
        "import config from './staging.ts'",
        "deploy-staging.yml",
      ].join("\n"),
    ),
    [],
  );
});

await test("an in-cluster service host fails", () => {
  assert.deepEqual(
    leakedHosts("redis://foo.svc.cluster.local:6379\nmongo at db.foo.svc"),
    [
      ["cluster-internal host", "foo.svc.cluster.local"],
      ["cluster-internal host", "db.foo.svc"],
    ],
  );
});

await test("an antelopejs.cloud subdomain other than the API fails", () => {
  assert.deepEqual(leakedHosts("https://made-up.antelopejs.cloud/login"), [
    ["non-production antelopejs.cloud host", "made-up.antelopejs.cloud"],
  ]);
});

await test("the production API and the console origin pass", () => {
  assert.deepEqual(
    leakedHosts(
      "https://api.antelopejs.cloud/api/cloud/health\nhttps://antelopejs.cloud/cloud/projects",
    ),
    [],
  );
});

await test("a finding names its file and line", () => {
  assert.deepEqual(
    findLeaks("notes.md", "one\ntwo\nfoo.svc.cluster.local").map(
      ({ path, line }) => `${path}:${line}`,
    ),
    ["notes.md:3"],
  );
});
