import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { recordReview, reviewState } from "../scripts/lib/review-state.mjs";
import { SCRIPTS, removeDir, tempRepo } from "./helpers.mjs";

const FORGE = { remote: "origin", defaultBranch: "main" };

// A repository on feat/x with a bare repository as origin; main is pushed, feat/x has one commit.
function shippedRepo() {
  const repo = tempRepo();
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), "flow-remote-"));
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  repo.git("remote", "add", "origin", bare);
  repo.git("push", "-q", "origin", "main");
  repo.git("switch", "-q", "-c", "feat/x");
  repo.write("a.txt", "a\n");
  repo.git("add", ".");
  repo.git("commit", "-q", "-m", "feat: a");
  const push = () => repo.git("push", "-q", "-u", "origin", "feat/x");
  return { ...repo, push, cleanup: () => { repo.cleanup(); removeDir(bare); } };
}

const state = (repo) => reviewState(repo.dir, { forge: FORGE });

test("a branch without a review record gets the full review against the remote's base branch", () => {
  const repo = shippedRepo();
  try {
    repo.push();
    assert.deepEqual(state(repo), {
      mode: "full",
      base: "origin/main",
      since: null,
      rebased: false,
      reason: "no full review recorded for the branch on this machine",
      review: null,
      coversHead: false,
    });
  } finally {
    repo.cleanup();
  }
});

test("a pending review gets the full review again: its report was lost", () => {
  const repo = shippedRepo();
  try {
    repo.push();
    recordReview(repo.dir, "pending");
    assert.equal(state(repo).mode, "full");
    assert.match(state(repo).reason, /pending or was lost/);
  } finally {
    repo.cleanup();
  }
});

test("a done review checks only what is new since the last push", () => {
  const repo = shippedRepo();
  try {
    repo.push();
    recordReview(repo.dir, "done");
    repo.write("b.txt", "b\n");
    repo.git("add", ".");
    repo.git("commit", "-q", "-m", "fix: b");
    assert.deepEqual(state(repo), { mode: "incremental", base: "origin/main", since: "origin/feat/x", rebased: false, reason: "the full review is done", review: "done", coversHead: false });
  } finally {
    repo.cleanup();
  }
});

test("a done review of a branch that is not on the remote gets the full review", () => {
  const repo = shippedRepo();
  try {
    recordReview(repo.dir, "done");
    assert.equal(state(repo).mode, "full");
    assert.match(state(repo).reason, /not on the remote/);
  } finally {
    repo.cleanup();
  }
});

test("rewritten history since the last push is reported as rebased", () => {
  const repo = shippedRepo();
  try {
    repo.push();
    recordReview(repo.dir, "done");
    repo.git("commit", "-q", "--amend", "-m", "feat: a, reworded");
    assert.equal(state(repo).rebased, true);
  } finally {
    repo.cleanup();
  }
});

test("only a draft that ship opened is marked ready, once, and only after the review is done", () => {
  const repo = shippedRepo();
  try {
    assert.deepEqual(recordReview(repo.dir, "pending", { draft: true }), { branch: "feat/x", review: "pending", draft: true });
    assert.deepEqual(recordReview(repo.dir, "ready"), { branch: "feat/x", review: "pending", markReady: false }, "not while the report is out");
    assert.deepEqual(recordReview(repo.dir, "done"), { branch: "feat/x", review: "done", draft: true });
    assert.deepEqual(recordReview(repo.dir, "ready"), { branch: "feat/x", review: "done", markReady: true });
    assert.deepEqual(recordReview(repo.dir, "ready"), { branch: "feat/x", review: "done", markReady: false }, "marked ready once");
    recordReview(repo.dir, "pending");
    recordReview(repo.dir, "done");
    assert.equal(recordReview(repo.dir, "ready").markReady, false, "a review without a draft of ship's own");
  } finally {
    repo.cleanup();
  }
});

test("a detached HEAD or a repository without a remote gets the full review", () => {
  const repo = shippedRepo();
  try {
    assert.equal(reviewState(repo.dir, { forge: { remote: null, defaultBranch: null } }).mode, "full");
    repo.git("checkout", "-q", "--detach");
    assert.equal(state(repo).mode, "full");
    assert.throws(() => recordReview(repo.dir, "done"), /no branch/);
  } finally {
    repo.cleanup();
  }
});

test("run as a script, it records and reports the review", () => {
  const repo = shippedRepo();
  const script = (...args) => spawnSync(process.execPath, [path.join(SCRIPTS, "review-state.mjs"), ...args], { cwd: repo.dir, encoding: "utf8" });
  try {
    repo.push();
    assert.equal(JSON.parse(script().stdout).mode, "full");
    assert.equal(JSON.parse(script("pending", "--draft").stdout).draft, true);
    assert.equal(JSON.parse(script("done").stdout).draft, true);
    assert.equal(JSON.parse(script("ready").stdout).markReady, true);
    assert.equal(JSON.parse(script().stdout).mode, "incremental");
    const wrong = script("finished");
    assert.equal(wrong.status, 1);
    assert.match(JSON.parse(wrong.stdout).error, /unknown review state/);
  } finally {
    repo.cleanup();
  }
});

test("done covers the commit it was recorded on", () => {
  const repo = shippedRepo();
  try {
    repo.push();
    recordReview(repo.dir, "done");
    assert.equal(state(repo).review, "done");
    assert.equal(state(repo).coversHead, true);
  } finally {
    repo.cleanup();
  }
});

test("a commit after done is not covered", () => {
  const repo = shippedRepo();
  try {
    repo.push();
    recordReview(repo.dir, "done");
    repo.write("b.txt", "b\n");
    repo.git("add", ".");
    repo.git("commit", "-q", "-m", "fix: b");
    const after = state(repo);
    assert.equal(after.review, "done");
    assert.equal(after.coversHead, false);
    assert.equal(after.mode, "incremental");
  } finally {
    repo.cleanup();
  }
});

test("pending and no record do not cover HEAD", () => {
  const repo = shippedRepo();
  try {
    repo.push();
    assert.equal(state(repo).review, null);
    assert.equal(state(repo).coversHead, false);
    recordReview(repo.dir, "pending");
    assert.equal(state(repo).review, "pending");
    assert.equal(state(repo).coversHead, false);
  } finally {
    repo.cleanup();
  }
});
