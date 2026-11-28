// Historical classification corrections are pinned to an exact commit and title.
// PR #357 raises the Node security patch floor within the supported Node major;
// it is a patch release with an upgrade notice, not an app major release.
const nodeSecurityPatchCommit = "669d43fb7cf51b305127b16055fb2e96d89c6331";
const nodeSecurityPatchTitle =
  "build(deps)!: update Node.js to 26.13.1 security release";

export function correctReleaseTitle(sha, title) {
  if (sha !== nodeSecurityPatchCommit) {
    return title;
  }
  if (title !== nodeSecurityPatchTitle) {
    throw new Error(`Release correction title mismatch for ${sha}.`);
  }
  return "build(deps): update Node.js to 26.13.1 security release";
}
