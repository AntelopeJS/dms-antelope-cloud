import assert from "node:assert/strict";
import { slugify } from "../../slug";

const AS_ANTELOPE_CLOUD_SLUGIFIES: [string, string][] = [
  ["Café", "cafe"],
  ["Café Crème", "cafe-creme"],
  ["naïve-ÉTÉ--2", "naive-ete-2"],
  ["Ölçü Ağı", "olcu-ag"],
  ["  Straße  ", "stra-e"],
  ["Café_Facturier", "cafe-facturier"],
  ["My  App!! v2", "my-app-v2"],
  ["Acme Blog", "acme-blog"],
  ["--edges--", "edges"],
  ["!!!", ""],
  ["a".repeat(80), "a".repeat(63)],
  [`${"a".repeat(62)} b`, "a".repeat(62)],
];

describe("slugify", () => {
  for (const [name, slug] of AS_ANTELOPE_CLOUD_SLUGIFIES) {
    it(`names ${JSON.stringify(name)} ${JSON.stringify(slug)}, as AntelopeJS Cloud does`, () => {
      assert.equal(slugify(name), slug);
    });
  }
});
