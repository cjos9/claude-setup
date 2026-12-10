// Decides whether /flow:ship gives the branch its full review or checks only what is new since the
// last push, and records the review in the branch's local git config:
//   branch.<name>.flowReview      pending while a background report is out, done once it is handled
//   branch.<name>.flowReviewHead  the commit HEAD was on when the review was recorded as done
//   branch.<name>.flowDraft       true while the request is a draft that /flow:ship opened
// Without a record the branch gets its full review, also on another machine. coversHead tells the
// merge whether the done review covers what would be merged: no commit since it was recorded.
import { spawnSync } from "node:child_process";
import { describeRepo } from "./forge.mjs";

function defaultRun(file, args) {
  const result = spawnSync(file, args, {
    encoding: "utf8",
    timeout: 30000,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return { ok: result.status === 0, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

const gitIn = (cwd, run) => (...args) => run("git", ["-C", cwd, ...args]);
const currentBranch = (git) => git("branch", "--show-current").stdout.trim();

export function reviewState(cwd, { run = defaultRun, forge } = {}) {
  const git = gitIn(cwd, run);
  const { remote = null, defaultBranch = null } = forge ?? describeRepo(cwd);
  const base = remote && defaultBranch ? `${remote}/${defaultBranch}` : null;
  const branch = currentBranch(git);
  const get = (name) => (branch ? git("config", "--get", `branch.${branch}.${name}`).stdout.trim() : "");
  const recorded = get("flowReview");
  const review = recorded === "done" || recorded === "pending" ? recorded : null;
  const head = git("rev-parse", "HEAD").stdout.trim();
  const coversHead = review === "done" && head !== "" && get("flowReviewHead") === head;
  const full = (reason) => ({ mode: "full", base, since: null, rebased: false, reason, review, coversHead });
  if (!branch) return full("no branch checked out");
  if (!remote) return full("the repository has no remote");
  git("fetch", "--prune", "--quiet", remote);
  if (review === "pending") return full("the full review's report is pending or was lost");
  if (review !== "done") return full("no full review recorded for the branch on this machine");
  const since = `${remote}/${branch}`;
  if (!git("rev-parse", "--verify", "--quiet", `refs/remotes/${since}`).ok) return full("the branch is not on the remote");
  const rebased = !git("merge-base", "--is-ancestor", since, "HEAD").ok;
  return { mode: "incremental", base, since, rebased, reason: "the full review is done", review, coversHead };
}

// Records the review. "pending": a background report is out (draft: the request opens as a draft).
// "done": its findings are handled. "ready": the handled review is pushed; answers whether the
// request is a draft that /flow:ship opened and should now be marked ready, once.
export function recordReview(cwd, state, { draft = false, run = defaultRun } = {}) {
  const git = gitIn(cwd, run);
  const branch = currentBranch(git);
  if (!branch) throw new Error("no branch checked out");
  const key = (name) => `branch.${branch}.${name}`;
  const get = (name) => git("config", "--get", key(name)).stdout.trim();
  if (state === "pending") {
    git("config", key("flowReview"), "pending");
    if (draft) git("config", key("flowDraft"), "true");
    return { branch, review: "pending", draft: get("flowDraft") === "true" };
  }
  if (state === "done") {
    git("config", key("flowReview"), "done");
    git("config", key("flowReviewHead"), git("rev-parse", "HEAD").stdout.trim());
    return { branch, review: "done", draft: get("flowDraft") === "true" };
  }
  if (state === "ready") {
    const markReady = get("flowReview") === "done" && get("flowDraft") === "true";
    if (markReady) git("config", "--unset", key("flowDraft"));
    return { branch, review: get("flowReview") || null, markReady };
  }
  throw new Error(`unknown review state: ${state}`);
}
