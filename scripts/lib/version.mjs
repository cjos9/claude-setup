// The version of the claude-setup checkout the installer runs from, as git describe gives it: the
// release tag, how many commits past it the checkout is, and -dirty for uncommitted changes. Without
// a release tag it is the short commit id. null when the folder is not the top of its own git work
// tree (a folder inside another repository answers with that repository's version) or git fails.
import { spawnSync } from "node:child_process";
import path from "node:path";

function runGit(args) {
  const result = spawnSync("git", args, { encoding: "utf8", timeout: 10000, windowsHide: true });
  return { ok: result.status === 0, stdout: result.stdout ?? "" };
}

const samePath = (a, b, platform) => {
  const paths = platform === "win32" ? path.win32 : path.posix;
  const norm = (p) => paths.resolve(p).replace(/[\\/]+$/, "");
  return platform === "win32" ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
};

export function setupVersion(repo, run = runGit, platform = process.platform) {
  const top = run(["-C", repo, "rev-parse", "--show-toplevel"]);
  if (!top.ok || !samePath(top.stdout.trim(), repo, platform)) return null;
  const result = run(["-C", repo, "describe", "--tags", "--match", "v[0-9]*", "--always", "--dirty"]);
  const version = result.ok ? result.stdout.trim() : "";
  return version || null;
}
