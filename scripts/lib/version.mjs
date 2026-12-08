// The version of the claude-setup checkout the installer runs from, as git describe gives it: the
// release tag, how many commits past it the checkout is, and -dirty for uncommitted changes. Without
// a release tag it is the short commit id; outside a git checkout it is null.
import { spawnSync } from "node:child_process";

function runGit(args) {
  const result = spawnSync("git", args, { encoding: "utf8", timeout: 10000, windowsHide: true });
  return { ok: result.status === 0, stdout: result.stdout ?? "" };
}

export function setupVersion(repo, run = runGit) {
  const result = run(["-C", repo, "describe", "--tags", "--match", "v[0-9]*", "--always", "--dirty"]);
  const version = result.ok ? result.stdout.trim() : "";
  return version || null;
}
