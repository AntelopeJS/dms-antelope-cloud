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

await test("staging as an environment name passes", () => {
  assert.deepEqual(
    leakedHosts(
      "git push origin env/staging\nPreview → Staging → Production\nenvironments.staging.branch",
    ),
    [],
  );
});

await test("a cluster.local host fails", () => {
  assert.deepEqual(leakedHosts("redis://foo.svc.cluster.local:6379"), [
    ["cluster.local host", "foo.svc.cluster.local"],
  ]);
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
