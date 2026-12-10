import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isMergeWord, mergeContext } from "../scripts/lib/merge-word.mjs";
import { SCRIPTS } from "./helpers.mjs";

test("only the exact word merge counts", () => {
  for (const prompt of ["merge", " Merge ", "MERGE\n"]) assert.equal(isMergeWord(prompt), true, JSON.stringify(prompt));
  for (const prompt of ["merge it", "don't merge", "merge?", "merge.", "mergen", "merge\nnow", "", undefined, 42]) {
    assert.equal(isMergeWord(prompt), false, JSON.stringify(prompt));
  }
});

test("the merge context tells Claude to merge now and carries the steps", () => {
  const out = JSON.parse(mergeContext("STEP-MARKER"));
  assert.equal(out.hookSpecificOutput.hookEventName, "UserPromptSubmit");
  assert.match(out.hookSpecificOutput.additionalContext, /^flow: the user wrote merge\. Merge the current branch's request now, following these steps:/);
  assert.match(out.hookSpecificOutput.additionalContext, /STEP-MARKER$/);
});

test("the merge steps cover checks, review, unpushed work, strategy, worktrees and refusals", () => {
  const text = fs.readFileSync(path.join(SCRIPTS, "..", "skills", "ship", "merge.md"), "utf8");
  for (const needle of ["gh pr checks", "glab ci status", "review-state.mjs", "coversHead", "--merge", "--auto-merge=false", "--admin", "worktree", "git pull --ff-only", "counts as passed", "headRefOid", "--match-head-commit", "--sha", "--path-format=absolute", "'@{u}..HEAD'", "Automatically delete head branches"]) {
    assert.ok(text.includes(needle), needle);
  }
  assert.doesNotMatch(text, /git\/refs\/heads/, "no ref deletion through the API, which would ask");
});
