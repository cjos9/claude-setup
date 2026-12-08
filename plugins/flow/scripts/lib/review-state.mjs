// Decides whether /flow:ship gives the branch its full review or checks only what is new since the
// last push. The forge's draft state is the record: a request opened while its review report is
// pending stays a draft until the findings are handled, so an open, ready request counts as
// reviewed. Every probe is a command that may fail; a failure counts as "no request".
import { spawnSync } from "node:child_process";
import { describeRepo } from "./forge.mjs";

function defaultRun(file, args, { cwd } = {}) {
  const result = spawnSync(file, args, {
    cwd,
    encoding: "utf8",
    timeout: 30000,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1", NO_COLOR: "1" },
  });
  return { ok: result.status === 0, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// The branch's open request as { url, draft }, null when there is none, undefined when no CLI can ask.
// Lists, not `view <branch>`: view may pick an older, merged request of the same branch.
function findRequest(forge, branch, run, cwd) {
  if (forge.kind === "github" && forge.cli === "gh") {
    const result = run("gh", ["pr", "list", "--head", branch, "--state", "open", "--json", "url,state,isDraft"], { cwd });
    const pr = (result.ok ? parseJson(result.stdout) : null)?.find?.((item) => item?.state === "OPEN");
    return pr ? { url: pr.url ?? null, draft: pr.isDraft === true } : null;
  }
  if (forge.kind === "gitlab" && forge.cli === "glab") {
    const result = run("glab", ["mr", "list", "--source-branch", branch, "--output", "json"], { cwd });
    const mr = (result.ok ? parseJson(result.stdout) : null)?.find?.((item) => item?.state === "opened");
    return mr ? { url: mr.web_url ?? null, draft: (mr.draft ?? mr.work_in_progress) === true } : null;
  }
  return undefined;
}

export function reviewState(cwd, { run = defaultRun, forge = describeRepo(cwd) } = {}) {
  const full = (reason, request = null) => ({ mode: "full", request, since: null, reason });
  const git = (...args) => run("git", ["-C", cwd, ...args], { cwd });
  const branch = git("branch", "--show-current").stdout.trim();
  if (!branch) return full("no branch checked out");
  const remote = forge.remote;
  if (!remote) return full("the repository has no remote");
  git("fetch", "--prune", "--quiet", remote);
  const onRemote = git("rev-parse", "--verify", "--quiet", `refs/remotes/${remote}/${branch}`).ok;
  const request = findRequest(forge, branch, run, cwd);
  const since = onRemote ? `${remote}/${branch}` : forge.defaultBranch ? `${remote}/${forge.defaultBranch}` : null;
  if (request === undefined) {
    return onRemote
      ? { mode: "incremental", request: null, since, reason: "no CLI to ask the forge; the branch is on the remote" }
      : full("no CLI to ask the forge; the branch is not on the remote yet");
  }
  if (!request) return full("no open request for the branch");
  if (request.draft) return full("the request is a draft: its review report is pending or was lost", request);
  return { mode: "incremental", request, since, reason: "the request is ready: its full review is done" };
}
