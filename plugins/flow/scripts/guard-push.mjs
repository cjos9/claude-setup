#!/usr/bin/env node
// PreToolUse hook: asks the user before Claude pushes to the default branch (or main/master), pushes
// tags, force-pushes (with a lease and --force-if-includes, only to those branches), requests an
// auto-merge, merges a pull or merge request, starts a deploy-capable pipeline or publishes a release. Outside /flow:ship it
// denies every other push and the opening of a pull or merge request. In the turn where the user
// wrote merge (the merge gate) it allows a plain merge of the request without asking. Every other
// command passes untouched.
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { preToolUseDecision, runHook } from "./lib/hook-io.mjs";
import { assessCommand, assessShipAction, isPlainMerge, nativeDir } from "./lib/push-rules.mjs";
import { isGateOpen } from "./lib/ship-gate.mjs";

// Git Bash's own mapping for POSIX paths like /tmp; null when cygpath is not available.
function cygpath(dir) {
  const result = spawnSync("cygpath", ["-w", dir], { encoding: "utf8", timeout: 2000, windowsHide: true });
  const mapped = result.status === 0 ? result.stdout.trim() : "";
  return mapped || null;
}

// Runs git in a directory taken from the command (null = the hook's cwd); null when it cannot.
function gitIn(cwd, dir, args) {
  try {
    const native = dir === null ? cwd : nativeDir(dir, { cygpath });
    if (native === null) return null;
    return execFileSync("git", ["-C", path.resolve(cwd, native), ...args], {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

// The current branch of a directory: its name, "" for a detached HEAD, null when unknown.
const branchResolver = (cwd) => (dir) => gitIn(cwd, dir, ["branch", "--show-current"]);

// The remote's default branch as the local clone knows it (refs/remotes/<remote>/HEAD), or null.
const defaultBranchResolver = (cwd) => (dir, remote) => {
  const ref = gitIn(cwd, dir, ["symbolic-ref", "--quiet", "--short", `refs/remotes/${remote}/HEAD`]);
  return ref?.startsWith(`${remote}/`) ? ref.slice(remote.length + 1) : null;
};

await runHook(async (input) => {
  const command = input.tool_input?.command;
  if (typeof command !== "string") return null;
  const cwd = input.cwd ?? process.cwd();
  const shell = input.tool_name === "PowerShell" ? "powershell" : "bash";
  const options = { branchOf: branchResolver(cwd), defaultBranchOf: defaultBranchResolver(cwd), shell };
  // Subagents and background agents only read a gate: one left over from an earlier turn must not bind it.
  const gate = { promptId: input.prompt_id, readOnly: typeof input.agent_id === "string" };
  const session = typeof input.session_id === "string" ? input.session_id : null;
  const reason = assessCommand(command, options);
  // Checked on every call, like the ship gate, so the merge turn's first shell call binds the gate.
  const mergeOpen = session !== null && isGateOpen(session, { ...gate, kind: "merge" });
  // The user wrote merge: one lone plain merge goes through without asking. Anything chained to it
  // gets the usual answer.
  if (reason && mergeOpen && isPlainMerge(command)) {
    return preToolUseDecision("allow", "flow: the user wrote merge");
  }
  if (reason) return preToolUseDecision("ask", `flow: ${reason}. Approve only if you intend exactly this.`);
  // Without a session id the gate cannot be known: fail open. Every shell call of the main agent
  // checks the gate, so the first one of the /flow:ship turn binds it to that turn's prompt id.
  const shipAction = session === null || isGateOpen(session, gate) ? null : assessShipAction(command, { shell });
  if (shipAction) {
    return preToolUseDecision(
      "deny",
      `flow: ${shipAction}, which only /flow:ship does. Don't push or open the request yourself: tell the user the branch is ready and that they can type /flow:ship.`,
    );
  }
  return null;
});
