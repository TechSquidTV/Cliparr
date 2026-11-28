import assert from "node:assert/strict";
import test from "node:test";

import { summarizeChanges } from "#release/conventional.mjs";
import { correctReleaseTitle } from "#release/corrections.mjs";

const sha = "669d43fb7cf51b305127b16055fb2e96d89c6331";
const title = "build(deps)!: update Node.js to 26.13.1 security release";

void test("classifies the historical Node security patch as a patch", () => {
  assert.equal(
    summarizeChanges([correctReleaseTitle(sha, title)]).releaseType,
    "patch",
  );
});

void test("does not suppress other breaking changes or similarly titled commits", () => {
  assert.equal(
    summarizeChanges([correctReleaseTitle("other", title)]).releaseType,
    "major",
  );
  assert.equal(
    summarizeChanges([
      correctReleaseTitle(sha, title),
      correctReleaseTitle("other", "feat(server)!: change authentication"),
    ]).releaseType,
    "major",
  );
});

void test("rejects a correction when the pinned commit title does not match", () => {
  assert.throws(
    () => correctReleaseTitle(sha, "fix: different change"),
    /title mismatch/u,
  );
});
