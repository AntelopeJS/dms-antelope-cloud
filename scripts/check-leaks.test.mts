import assert from "node:assert/strict";
import { test } from "node:test";
import { addedLineFindings, findLeaks } from "./check-leaks.mts";

function leakedHosts(content: string): [string, string][] {
  return findLeaks("example.md", content).map(({ rule, host }) => [rule, host]);
}

await test("a URL whose host names staging fails, whatever its domain", () => {
  assert.deepEqual(
    leakedHosts(
      [
        "GET https://api-staging.example.test/health",
        "url=https://foo-staging.vercel.app",
        "see <HTTPS://Staging.Acme.Dev/status>",
        "Staging runs at https://staging-one.acme.dev.",
        "See **https://staging-two.acme.dev** or https://staging-three.acme.dev!",
        "clone https://user:pw@staging-four.acme.dev/x.git",
      ].join("\n"),
    ),
    [
      ["staging host", "api-staging.example.test"],
      ["staging host", "foo-staging.vercel.app"],
      ["staging host", "staging.acme.dev"],
      ["staging host", "staging-one.acme.dev"],
      ["staging host", "staging-two.acme.dev"],
      ["staging host", "staging-three.acme.dev"],
      ["staging host", "staging-four.acme.dev"],
    ],
  );
});

await test("a URL whose host is partly a template fails on the part it spells out", () => {
  assert.deepEqual(
    leakedHosts(
      [
        "fetch(`https://${slug}.staging-one.acme.dev/health`)",
        "https://<name>.staging-two.acme.dev",
        "https://{{ .Values.name }}.staging-three.acme.dev",
        "https://$NAME.staging-four.acme.dev",
        "https://pr-${id}-${name}.staging-five.acme.dev",
        "https://${slug}-staging.acme.dev",
        "http://${name}.foo.svc:8080",
        "http://foo.svc${path}",
        "https://${name}.antelopejs.cloud",
        "({ url: 'https://staging-six.acme.dev' }.url)",
        "fetch(`https://${path.split('/')[0]}.staging-seven.acme.dev`)",
        "https://<owner/name>.staging-eight.acme.dev",
        "https://user:${secrets/token}@staging-nine.acme.dev",
        "<b>http://bar.svc</b>.",
      ].join("\n"),
    ),
    [
      ["staging host", "_.staging-one.acme.dev"],
      ["staging host", "_.staging-two.acme.dev"],
      ["staging host", "_.staging-three.acme.dev"],
      ["staging host", "_.staging-four.acme.dev"],
      ["staging host", "pr-_-_.staging-five.acme.dev"],
      ["staging host", "_-staging.acme.dev"],
      ["cluster-internal host", "_.foo.svc"],
      ["cluster-internal host", "foo.svc"],
      ["non-production antelopejs.cloud host", "_.antelopejs.cloud"],
      ["staging host", "staging-six.acme.dev"],
      ["staging host", "_.staging-seven.acme.dev"],
      ["staging host", "_.staging-eight.acme.dev"],
      ["staging host", "staging-nine.acme.dev"],
      ["cluster-internal host", "bar.svc"],
    ],
  );
});

await test("a host after a password with @, or behind escaped slashes, fails", () => {
  assert.deepEqual(
    leakedHosts(
      [
        "clone https://user:p@ss@staging-one.acme.dev/x.git",
        "https://user:pw@staging-two.acme.dev,owner@acme.dev",
        String.raw`{"url":"https:\/\/staging-three.acme.dev\/x"}`,
        String.raw`"{\"url\":\"https:\\/\\/staging-four.acme.dev\\/x\"}"`,
        "https://one.acme.dev,https://staging-five.acme.dev",
        "ask about https://staging-six.acme.dev@",
      ].join("\n"),
    ),
    [
      ["staging host", "staging-one.acme.dev"],
      ["staging host", "staging-two.acme.dev"],
      ["staging host", "staging-three.acme.dev"],
      ["staging host", "staging-four.acme.dev"],
      ["staging host", "staging-five.acme.dev"],
      ["staging host", "staging-six.acme.dev"],
    ],
  );
});

await test("a user name or a path that names staging is no host", () => {
  assert.deepEqual(
    leakedHosts(
      [
        "https://staging-bot:pw@acme.dev/x.git",
        "https://acme.dev/@staging-one.acme.dev",
        String.raw`"https:\/\/acme.dev\/staging-two"`,
        "https://${staging/slug}.acme.dev",
      ].join("\n"),
    ),
    [],
  );
});

await test("a bare host under an Antelope domain fails when it names staging", () => {
  assert.deepEqual(
    leakedHosts(
      [
        "deploy to made-up-staging.antelopejs.io",
        "Made-Up.Staging.AntelopeJS.com is down",
        "certificate for *.made-up-staging.antelopejs.io",
        "**made-up-staging.antelopejs.io** and _made-up-staging.antelopejs.com_",
        "cookieDomain: .made-up-staging.antelopejs.cloud",
      ].join("\n"),
    ),
    [
      ["staging host", "made-up-staging.antelopejs.io"],
      ["staging host", "made-up.staging.antelopejs.com"],
      ["staging host", "*.made-up-staging.antelopejs.io"],
      ["staging host", "made-up-staging.antelopejs.io"],
      ["staging host", "made-up-staging.antelopejs.com"],
      ["staging host", "made-up-staging.antelopejs.cloud"],
      [
        "non-production antelopejs.cloud host",
        "made-up-staging.antelopejs.cloud",
      ],
    ],
  );
});

await test("staging as an environment name, in code or in a file name passes", () => {
  assert.deepEqual(
    leakedHosts(
      [
        "git push origin env/staging",
        "Preview → Staging → Production",
        "return environments.staging.app;",
        "matrix.staging.os, environments.staging.id",
        "stagingLogger.info(message)",
        "import config from './vite.config.staging.ts'",
        "staging.test.ts deploy-staging.tf staging.module.ts",
        "this.svc.call(); const s = this.deps.svc;",
        "fetch(`https://$STAGING_HOST/health`)",
        "fetch(`https://${stagingSlug}.acme.dev/health`)",
      ].join("\n"),
    ),
    [],
  );
});

await test("an in-cluster service host fails, bare or in a URL", () => {
  assert.deepEqual(
    leakedHosts(
      [
        "redis://foo.svc.cluster.local:6379",
        "mongodb://db.foo.svc:27017/app",
        "http://web.foo.svc./health",
        "clusterDomain: cluster.local",
        "*.svc.cluster.local",
        "NO_PROXY=localhost,.cluster.local and **foo.svc.cluster.local**",
      ].join("\n"),
    ),
    [
      ["cluster-internal host", "foo.svc.cluster.local"],
      ["cluster-internal host", "db.foo.svc"],
      ["cluster-internal host", "web.foo.svc"],
      ["cluster-internal host", "cluster.local"],
      ["cluster-internal host", "*.svc.cluster.local"],
      ["cluster-internal host", "cluster.local"],
      ["cluster-internal host", "foo.svc.cluster.local"],
    ],
  );
});

await test("an antelopejs.cloud subdomain other than the API fails", () => {
  assert.deepEqual(
    leakedHosts(
      "https://made-up.antelopejs.cloud/login\nmade-up.antelopejs.cloud",
    ),
    [
      ["non-production antelopejs.cloud host", "made-up.antelopejs.cloud"],
      ["non-production antelopejs.cloud host", "made-up.antelopejs.cloud"],
    ],
  );
});

await test("the production API and the console origin pass", () => {
  assert.deepEqual(
    leakedHosts(
      "https://api.antelopejs.cloud/api/cloud/health\nhttps://antelopejs.cloud/cloud/projects\napi.antelopejs.cloud",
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

await test("an added line that starts with ++ is read as text, not as a file header", () => {
  assert.deepEqual(
    addedLineFindings("abc1234", [
      "diff --git a/notes.md b/notes.md",
      "--- a/notes.md",
      "+++ b/notes.md",
      "@@ -4,0 +5,2 @@",
      "+++ see https://staging-one.acme.dev",
      "+https://staging-two.acme.dev",
      "diff --git a/other.md b/other.md",
      "--- a/other.md",
      "+++ b/other.md",
      "@@ -0,0 +1 @@",
      "+https://staging-three.acme.dev",
    ]).map(({ path, line, host }) => `${path}:${line} ${host}`),
    [
      "commit abc1234 notes.md:5 staging-one.acme.dev",
      "commit abc1234 notes.md:6 staging-two.acme.dev",
      "commit abc1234 other.md:1 staging-three.acme.dev",
    ],
  );
});
