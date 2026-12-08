import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { reviewState } from "../scripts/lib/review-state.mjs";
import { SCRIPTS, tempRepo } from "./helpers.mjs";

const GITHUB = { remote: "origin", kind: "github", cli: "gh", defaultBranch: "main" };
const GITLAB = { remote: "origin", kind: "gitlab", cli: "glab", defaultBranch: "main" };
const NO_CLI = { remote: "origin", kind: "gitlab", cli: null, defaultBranch: "main" };

// A fake runner for git, gh and glab; every call is recorded as one line.
function fakeRun({ branch = "feat/x", remoteRef = true, gh, glab } = {}) {
  const calls = [];
  const run = (file, args) => {
    const line = [file, ...args].join(" ");
    calls.push(line);
    if (file === "git" && args.includes("--show-current")) return { ok: true, stdout: `${branch}\n` };
    if (file === "git" && args.includes("fetch")) return { ok: true, stdout: "" };
    if (file === "git" && args.includes("rev-parse")) return { ok: remoteRef, stdout: remoteRef ? "abc\n" : "" };
    if (file === "gh") return gh ?? { ok: false, stdout: "" };
    if (file === "glab") return glab ?? { ok: false, stdout: "" };
    return { ok: false, stdout: "" };
  };
  return { run, calls };
}

const ghPr = (fields) => ({ ok: true, stdout: JSON.stringify([{ url: "https://github.com/o/r/pull/7", state: "OPEN", isDraft: false, ...fields }]) });
const glabMr = (fields) => ({ ok: true, stdout: JSON.stringify([{ web_url: "https://gitlab.com/g/r/-/merge_requests/7", state: "opened", draft: false, ...fields }]) });

test("a branch without a request gets the full review", () => {
  const { run } = fakeRun({ remoteRef: false });
  assert.deepEqual(reviewState("/repo", { run, forge: GITHUB }), {
    mode: "full",
    request: null,
    since: null,
    reason: "no open request for the branch",
  });
});

test("a draft request gets the full review: its report is pending or was lost", () => {
  const { run } = fakeRun({ gh: ghPr({ isDraft: true }) });
  const state = reviewState("/repo", { run, forge: GITHUB });
  assert.equal(state.mode, "full");
  assert.deepEqual(state.request, { url: "https://github.com/o/r/pull/7", draft: true });
});

test("a ready request counts as reviewed: later ships check only what is new since the last push", () => {
  const { run, calls } = fakeRun({ gh: ghPr() });
  const state = reviewState("/repo", { run, forge: GITHUB });
  assert.equal(state.mode, "incremental");
  assert.equal(state.since, "origin/feat/x");
  assert.deepEqual(state.request, { url: "https://github.com/o/r/pull/7", draft: false });
  assert.ok(calls.includes("git -C /repo fetch --prune --quiet origin"), "stale remote-tracking refs are pruned first");
  assert.ok(calls.includes("gh pr list --head feat/x --state open --json url,state,isDraft"), calls.join("\n"));
});

test("a ready request whose remote branch is gone is checked against the base branch", () => {
  const { run } = fakeRun({ remoteRef: false, gh: ghPr() });
  assert.equal(reviewState("/repo", { run, forge: GITHUB }).since, "origin/main");
});

test("closed and merged requests, and failing lookups, count as no request", () => {
  for (const gh of [ghPr({ state: "CLOSED" }), ghPr({ state: "MERGED" }), { ok: true, stdout: "[]" }, { ok: true, stdout: "{}" }, { ok: false, stdout: "" }, { ok: true, stdout: "not json" }]) {
    const { run } = fakeRun({ gh });
    assert.equal(reviewState("/repo", { run, forge: GITHUB }).mode, "full", gh.stdout);
  }
});

test("GitLab merge requests answer through glab, drafts included", () => {
  const ready = fakeRun({ glab: glabMr() });
  const state = reviewState("/repo", { run: ready.run, forge: GITLAB });
  assert.equal(state.mode, "incremental");
  assert.deepEqual(state.request, { url: "https://gitlab.com/g/r/-/merge_requests/7", draft: false });
  assert.ok(ready.calls.includes("glab mr list --source-branch feat/x --output json"), ready.calls.join("\n"));
  assert.equal(reviewState("/repo", { run: fakeRun({ glab: glabMr({ draft: true }) }).run, forge: GITLAB }).mode, "full");
  assert.equal(reviewState("/repo", { run: fakeRun({ glab: glabMr({ draft: undefined, work_in_progress: true }) }).run, forge: GITLAB }).mode, "full");
  assert.equal(reviewState("/repo", { run: fakeRun({ glab: glabMr({ state: "merged" }) }).run, forge: GITLAB }).mode, "full");
});

test("without a CLI, a branch on the remote counts as reviewed", () => {
  assert.equal(reviewState("/repo", { run: fakeRun({ remoteRef: true }).run, forge: NO_CLI }).mode, "incremental");
  assert.equal(reviewState("/repo", { run: fakeRun({ remoteRef: false }).run, forge: NO_CLI }).mode, "full");
});

test("a detached HEAD or a repository without a remote gets the full review", () => {
  assert.equal(reviewState("/repo", { run: fakeRun({ branch: "" }).run, forge: GITHUB }).mode, "full");
  assert.equal(reviewState("/repo", { run: fakeRun().run, forge: { ...GITHUB, remote: null } }).mode, "full");
});

test("run as a script in a repository without a remote, it prints the full review", () => {
  const repo = tempRepo({ branch: "feat/x" });
  try {
    const result = spawnSync(process.execPath, [path.join(SCRIPTS, "review-state.mjs")], { cwd: repo.dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).mode, "full");
  } finally {
    repo.cleanup();
  }
});
