import assert from "node:assert/strict";
import { type UnprovidedNeed, unprovidedText } from "../../resources/cards";

const MONGODB: UnprovidedNeed = {
  module: "@antelopejs/mongodb",
  resource: "MongoDB",
  reason: "not_offered",
};

describe("Unprovided resource card text", () => {
  it("names the alternative Cloud offers in place of the generic text", () => {
    assert.equal(
      unprovidedText({
        ...MONGODB,
        alternative: { module: "@antelopejs/postgres", resource: "PostgreSQL" },
      }),
      "MongoDB is not available on AntelopeJS Cloud. Use PostgreSQL (@antelopejs/postgres) instead.",
    );
  });

  it("keeps the generic text when an older Cloud API sends no alternative", () => {
    assert.equal(
      unprovidedText(MONGODB),
      "AntelopeJS Cloud does not run it yet. Point the app to a database you run elsewhere.",
    );
  });
});
