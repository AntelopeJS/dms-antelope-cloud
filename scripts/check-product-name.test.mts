import assert from "node:assert/strict";
import { test } from "node:test";
import { findRetiredNames, scannedPaths } from "./check-product-name.mts";

function found(content: string): [number, string][] {
  return findRetiredNames("example.md", content).map(({ line, text }) => [
    line,
    text,
  ]);
}

await test("the old product name fails in any case and across a line break", () => {
  assert.deepEqual(
    found(
      [
        "Connect to Antelope Cloud.",
        '"title": "antelope cloud"',
        "Sign in to ANTELOPE  CLOUD and to Antelope",
        "Cloud again.",
      ].join("\n"),
    ),
    [
      [1, "Antelope Cloud"],
      [2, "antelope cloud"],
      [3, "ANTELOPE  CLOUD"],
      [3, "Antelope\nCloud"],
    ],
  );
});

await test("the old product name fails when a comment or a quote wraps it", () => {
  assert.deepEqual(
    found(
      [
        "/**",
        " * Refused once Antelope",
        " * Cloud answers.",
        " */",
        "  // signs in to Antelope",
        "  // Cloud again",
        "> through Antelope",
        "> Cloud.",
        "# set by Antelope",
        "# Cloud",
      ].join("\n"),
    ),
    [
      [2, "Antelope\n * Cloud"],
      [5, "Antelope\n  // Cloud"],
      [7, "Antelope\n> Cloud"],
      [9, "Antelope\n# Cloud"],
    ],
  );
});

await test("a near spelling of the new product name fails", () => {
  assert.deepEqual(
    found(
      [
        "Connect to AntelopeJS cloud.",
        "Connect to Antelope JS Cloud.",
        "Connect to Antelope-Cloud.",
        "Connect to AntelopeJS-Cloud.",
        "Connect to antelopejs Cloud.",
        " * Refused once Antelope",
        " * JS Cloud answers.",
      ].join("\n"),
    ),
    [
      [1, "AntelopeJS cloud"],
      [2, "Antelope JS Cloud"],
      [3, "Antelope-Cloud"],
      [4, "AntelopeJS-Cloud"],
      [5, "antelopejs Cloud"],
      [6, "Antelope\n * JS Cloud"],
    ],
  );
});

await test("the new product name and the technical identifiers pass", () => {
  assert.deepEqual(
    found(
      [
        "Connect to AntelopeJS Cloud.",
        'alt="DMS ANTELOPEJS CLOUD: part of AntelopeJS DMS"',
        " * refused once AntelopeJS",
        " * Cloud answers",
        "@antelopejs/dms-antelope-cloud registers the module antelope-cloud",
        "<AntelopeCloudPublishRoute />",
        "/modules/antelope-cloud/connection",
      ].join("\n"),
    ),
    [],
  );
});

await test("a changelog is not scanned while any other tracked file is", () => {
  assert.deepEqual(
    scannedPaths(["CHANGELOG.md", "README.md", "docs/CHANGELOG.md", ""]),
    ["README.md", "docs/CHANGELOG.md"],
  );
});

await test("the generated modules block is skipped and the lines after it keep their numbers", () => {
  assert.deepEqual(
    found(
      [
        "<!-- antelopejs-dms-modules:start -->",
        "| Publishes a project to Antelope Cloud |",
        "<!-- antelopejs-dms-modules:end -->",
        "Antelope Cloud",
      ].join("\n"),
    ),
    [[4, "Antelope Cloud"]],
  );
});
