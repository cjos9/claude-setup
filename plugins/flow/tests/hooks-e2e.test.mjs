import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { isGateOpen, openGate } from "../scripts/lib/ship-gate.mjs";
import { SCRIPTS, runScript, tempRepo } from "./helpers.mjs";

const decision = (stdout) => JSON.parse(stdout).hookSpecificOutput.permissionDecision;

test("guard-push asks before a plain push from main", (t) => {
  const repo = tempRepo();
  t.after(repo.cleanup);
  const result = runScript("guard-push.mjs", { tool_name: "Bash", tool_input: { command: "git push" }, cwd: repo.dir });
  assert.equal(result.status, 0);
  assert.equal(decision(result.stdout), "ask");
});

test("guard-push stays silent on a feature branch", (t) => {
  const repo = tempRepo({ branch: "feat/x" });
  t.after(repo.cleanup);
  const result = runScript("guard-push.mjs", { tool_name: "Bash", tool_input: { command: "git push -u origin HEAD" }, cwd: repo.dir });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
});

test("guard-push resolves git -C with a quoted Windows path", (t) => {
  const repo = tempRepo();
  t.after(repo.cleanup);
  const command = `git -C "${repo.dir}" push`;
  const result = runScript("guard-push.mjs", { tool_name: "PowerShell", tool_input: { command }, cwd: os.tmpdir() });
  assert.equal(decision(result.stdout), "ask");
});

const reasonOf = (stdout) => JSON.parse(stdout).hookSpecificOutput.permissionDecisionReason;
// C:\Users\me\repo -> /c/Users/me/repo, the form Git Bash uses.
const msysPath = (dir) => dir.replace(/^([A-Za-z]):[\\/]*/, (_, drive) => `/${drive.toLowerCase()}/`).replace(/\\/g, "/");
const guard = (command, cwd, tool = "Bash") => runScript("guard-push.mjs", { tool_name: tool, tool_input: { command }, cwd });

test("guard-push asks before a push from the remote's default branch, whatever its name", (t) => {
  const repo = tempRepo({ branch: "develop" });
  t.after(repo.cleanup);
  assert.equal(guard("git push", repo.dir).stdout, "", "without a known default branch develop is a feature branch");
  repo.git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/develop");
  const result = guard("git push", repo.dir);
  assert.equal(decision(result.stdout), "ask");
  assert.match(reasonOf(result.stdout), /develop/);
});

test("guard-push follows Git Bash paths to a repository on main", { skip: process.platform !== "win32" }, (t) => {
  const repo = tempRepo();
  t.after(repo.cleanup);
  const dir = msysPath(repo.dir);
  for (const command of [
    `cd "${dir}" && git push`,
    `git -C "${dir}" push`,
    `cd "${dir}" && git status && git push origin HEAD`,
  ]) {
    const result = guard(command, os.tmpdir());
    assert.equal(decision(result.stdout), "ask", command);
    assert.match(reasonOf(result.stdout), /main/, command);
  }
});

test("guard-push composes successive cd targets", (t) => {
  const main = tempRepo();
  const feature = tempRepo({ branch: "feat/x" });
  t.after(main.cleanup);
  t.after(feature.cleanup);
  const hop = (repo) => `cd "${path.dirname(repo.dir)}" && cd ${path.basename(repo.dir)} && git push`;
  assert.equal(guard(hop(feature), main.dir).stdout, "");
  const toMain = guard(hop(main), feature.dir);
  assert.equal(decision(toMain.stdout), "ask");
  assert.match(reasonOf(toMain.stdout), /publishes directly to main/);
});

test("guard-push follows Push-Location", (t) => {
  const main = tempRepo();
  const feature = tempRepo({ branch: "feat/x" });
  t.after(main.cleanup);
  t.after(feature.cleanup);
  assert.match(reasonOf(guard(`Push-Location "${main.dir}"; git push`, feature.dir, "PowerShell").stdout), /main/);
  assert.equal(guard(`Push-Location "${feature.dir}"; git push`, main.dir, "PowerShell").stdout, "");
});

test("guard-push asks when the branch cannot be determined", (t) => {
  const feature = tempRepo({ branch: "feat/x" });
  t.after(feature.cleanup);
  const missing = path.join(feature.dir, "does-not-exist");
  const result = guard(`cd "${missing}" && git push`, feature.dir);
  assert.equal(decision(result.stdout), "ask");
  assert.match(reasonOf(result.stdout), /could not be determined/);
});

// A ship-gate folder of its own per test, and the hook input of one session in it.
function gateEnv(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-gate-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { FLOW_SHIP_GATE_DIR: dir };
}
const inSession = (command, cwd, tool = "Bash") => ({ tool_name: tool, tool_input: { command }, cwd, session_id: "session-1" });

test("guard-push denies a feature-branch push and a new pull request outside /flow:ship", (t) => {
  const repo = tempRepo({ branch: "feat/x" });
  t.after(repo.cleanup);
  const env = gateEnv(t);
  for (const command of ["git push -u origin HEAD", "gh pr create --fill", "glab mr create --yes"]) {
    const result = runScript("guard-push.mjs", inSession(command, repo.dir), env);
    assert.equal(result.status, 0);
    assert.equal(decision(result.stdout), "deny", command);
    assert.match(reasonOf(result.stdout), /\/flow:ship/, command);
  }
  assert.equal(runScript("guard-push.mjs", inSession("gh pr view --json url", repo.dir), env).stdout, "");
});

test("the gate /flow:ship opens lets its session push, and the stop hook closes it", (t) => {
  const repo = tempRepo({ branch: "feat/x" });
  t.after(repo.cleanup);
  const env = gateEnv(t);
  const opened = spawnSync(process.execPath, [path.join(SCRIPTS, "ship-gate.mjs"), "open", "session-1"], { encoding: "utf8", env: { ...process.env, ...env } });
  assert.match(opened.stdout, /^open:/);
  assert.equal(runScript("guard-push.mjs", inSession("git push -u origin HEAD", repo.dir), env).stdout, "");
  assert.equal(runScript("guard-push.mjs", inSession("gh pr create --fill", repo.dir), env).stdout, "");
  const other = { ...inSession("git push", repo.dir), session_id: "session-2" };
  assert.equal(decision(runScript("guard-push.mjs", other, env).stdout), "deny", "another session stays closed");

  const stop = runScript("check-on-stop.mjs", { hook_event_name: "Stop", cwd: repo.dir, session_id: "session-1", stop_hook_active: false }, env);
  assert.equal(stop.stdout, "");
  assert.equal(decision(runScript("guard-push.mjs", inSession("git push", repo.dir), env).stdout), "deny");
});

test("the gate stays open while the stop hook keeps Claude working", (t) => {
  const repo = tempRepo({ branch: "feat/x" });
  t.after(repo.cleanup);
  const env = gateEnv(t);
  spawnSync(process.execPath, [path.join(SCRIPTS, "ship-gate.mjs"), "open", "session-1"], { env: { ...process.env, ...env } });
  repo.write(".claude/flow.json", JSON.stringify({ check: `node -e "process.exit(2)"`, checkOn: [".cs"] }));
  repo.write("a.cs", "class A {}");
  const stop = runScript("check-on-stop.mjs", { hook_event_name: "Stop", cwd: repo.dir, session_id: "session-1", stop_hook_active: false }, env);
  assert.equal(JSON.parse(stop.stdout).decision, "block");
  assert.equal(runScript("guard-push.mjs", inSession("git push", repo.dir), env).stdout, "");
});

test("merge opens the merge gate for its turn and tells Claude the steps", (t) => {
  const env = gateEnv(t);
  const dir = env.FLOW_SHIP_GATE_DIR;
  const prompt = (text) => ({ hook_event_name: "UserPromptSubmit", prompt: text, session_id: "session-1", prompt_id: "p1", cwd: os.tmpdir() });
  const other = runScript("merge-on-word.mjs", prompt("merge it"), env);
  assert.equal(other.status, 0);
  assert.equal(other.stdout, "");
  assert.deepEqual(fs.readdirSync(dir), []);
  const result = runScript("merge-on-word.mjs", prompt("merge"), env);
  const context = JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
  assert.match(context, /gh pr checks/);
  assert.doesNotMatch(context, /\$\{CLAUDE_PLUGIN_ROOT\}/, "the plugin root is filled in");
  // merge.md joins with "/", so on Windows the filled-in path mixes separators, which node accepts.
  const reviewState = `${path.dirname(SCRIPTS)}/scripts/review-state.mjs`;
  assert.ok(path.isAbsolute(reviewState));
  assert.ok(context.includes(reviewState), "the review-state path is absolute");
  assert.equal(isGateOpen("session-1", { dir, kind: "merge", promptId: "p1" }), true);
});

test("any other prompt closes a merge gate left open", (t) => {
  const env = gateEnv(t);
  const dir = env.FLOW_SHIP_GATE_DIR;
  openGate("session-1", { dir, kind: "merge" });
  const result = runScript("merge-on-word.mjs", { hook_event_name: "UserPromptSubmit", prompt: "what changed?", session_id: "session-1" }, env);
  assert.equal(result.stdout, "");
  assert.equal(isGateOpen("session-1", { dir, kind: "merge" }), false);
});

test("the merge gate opens unbound, so the turn's first merge binds it", (t) => {
  const env = gateEnv(t);
  const dir = env.FLOW_SHIP_GATE_DIR;
  runScript("merge-on-word.mjs", { hook_event_name: "UserPromptSubmit", prompt: "merge", session_id: "session-1", prompt_id: "from-prompt-hook" }, env);
  assert.equal(isGateOpen("session-1", { dir, kind: "merge", promptId: "from-tool-hook" }), true, "a differing prompt id from the tool hook still matches");
  assert.equal(isGateOpen("session-1", { dir, kind: "merge", promptId: "later" }), false);
});

test("the merge turn's first shell call binds the merge gate, so a later turn cannot use it", (t) => {
  const repo = tempRepo({ branch: "feat/x" });
  t.after(repo.cleanup);
  const env = gateEnv(t);
  openGate("session-1", { dir: env.FLOW_SHIP_GATE_DIR, kind: "merge" });
  runScript("guard-push.mjs", { ...inSession("gh pr checks", repo.dir), prompt_id: "merge-turn" }, env);
  const later = runScript("guard-push.mjs", { ...inSession("gh pr merge 5 --merge", repo.dir), prompt_id: "later-turn" }, env);
  assert.equal(decision(later.stdout), "ask");
});

test("an open merge gate allows a plain merge without asking", (t) => {
  const repo = tempRepo({ branch: "feat/x" });
  t.after(repo.cleanup);
  const env = gateEnv(t);
  openGate("session-1", { dir: env.FLOW_SHIP_GATE_DIR, kind: "merge", promptId: "p1" });
  const result = runScript("guard-push.mjs", { ...inSession("gh pr merge 5 --merge", repo.dir), prompt_id: "p1" }, env);
  assert.equal(decision(result.stdout), "allow");
});

test("an open merge gate does not allow commands chained to the merge", (t) => {
  const repo = tempRepo({ branch: "feat/x" });
  t.after(repo.cleanup);
  const env = gateEnv(t);
  openGate("session-1", { dir: env.FLOW_SHIP_GATE_DIR, kind: "merge", promptId: "p1" });
  for (const command of ["gh pr merge 5 --merge && git reset --hard HEAD~3", "gh pr merge 5 --merge; echo x > out.txt"]) {
    const result = runScript("guard-push.mjs", { ...inSession(command, repo.dir), prompt_id: "p1" }, env);
    assert.notEqual(decision(result.stdout), "allow", command);
  }
});

test("a closed, foreign or later merge gate still asks", (t) => {
  const repo = tempRepo({ branch: "feat/x" });
  t.after(repo.cleanup);
  const env = gateEnv(t);
  const dir = env.FLOW_SHIP_GATE_DIR;
  const merge = (promptId) => ({ ...inSession("gh pr merge 5 --merge", repo.dir), prompt_id: promptId });
  assert.equal(decision(runScript("guard-push.mjs", merge("p1"), env).stdout), "ask", "no gate");
  openGate("session-2", { dir, kind: "merge", promptId: "p1" });
  assert.equal(decision(runScript("guard-push.mjs", merge("p1"), env).stdout), "ask", "another session's gate");
  openGate("session-1", { dir, kind: "merge", promptId: "p1" });
  assert.equal(decision(runScript("guard-push.mjs", merge("p2"), env).stdout), "ask", "a later turn");
});

test("a subagent does not bind the merge gate", (t) => {
  const repo = tempRepo({ branch: "feat/x" });
  t.after(repo.cleanup);
  const env = gateEnv(t);
  openGate("session-1", { dir: env.FLOW_SHIP_GATE_DIR, kind: "merge" });
  const agent = { ...inSession("gh pr merge 5 --merge", repo.dir), prompt_id: "p1", agent_id: "a1" };
  assert.equal(decision(runScript("guard-push.mjs", agent, env).stdout), "ask");
});

test("the merge gate does not open pushes", (t) => {
  const repo = tempRepo({ branch: "feat/x" });
  t.after(repo.cleanup);
  const env = gateEnv(t);
  openGate("session-1", { dir: env.FLOW_SHIP_GATE_DIR, kind: "merge", promptId: "p1" });
  const result = runScript("guard-push.mjs", { ...inSession("gh pr merge 5 --merge && git push -u origin HEAD", repo.dir), prompt_id: "p1" }, env);
  assert.equal(decision(result.stdout), "ask", "a chained command gets the guard's usual answer, never allow");
});

test("the stop hook closes the merge gate too", (t) => {
  const repo = tempRepo({ branch: "feat/x" });
  t.after(repo.cleanup);
  const env = gateEnv(t);
  const dir = env.FLOW_SHIP_GATE_DIR;
  openGate("session-1", { dir });
  openGate("session-1", { dir, kind: "merge" });
  const stop = runScript("check-on-stop.mjs", { hook_event_name: "Stop", cwd: repo.dir, session_id: "session-1" }, env);
  assert.equal(stop.stdout, "");
  assert.equal(isGateOpen("session-1", { dir }), false);
  assert.equal(isGateOpen("session-1", { dir, kind: "merge" }), false);
});

test("the gate of an interrupted /flow:ship turn is closed for the next prompt", (t) => {
  const repo = tempRepo({ branch: "feat/x" });
  t.after(repo.cleanup);
  const env = gateEnv(t);
  spawnSync(process.execPath, [path.join(SCRIPTS, "ship-gate.mjs"), "open", "session-1"], { env: { ...process.env, ...env } });
  const shipTurn = { ...inSession("node forge.mjs", repo.dir), prompt_id: "prompt-ship" };
  assert.equal(runScript("guard-push.mjs", shipTurn, env).stdout, "", "the first shell call binds the gate");
  assert.equal(runScript("guard-push.mjs", { ...shipTurn, tool_input: { command: "git push -u origin HEAD" } }, env).stdout, "");
  const nextTurn = { ...inSession("git push", repo.dir), prompt_id: "prompt-next" };
  assert.equal(decision(runScript("guard-push.mjs", nextTurn, env).stdout), "deny");
});

test("the stop hook closes the gate even when the check fails to run", (t) => {
  const repo = tempRepo({ branch: "feat/x" });
  t.after(repo.cleanup);
  const env = gateEnv(t);
  spawnSync(process.execPath, [path.join(SCRIPTS, "ship-gate.mjs"), "open", "session-1"], { env: { ...process.env, ...env } });
  repo.write(".claude/flow.json", "{ not json");
  const stop = runScript("check-on-stop.mjs", { hook_event_name: "Stop", cwd: repo.dir, session_id: "session-1" }, env);
  assert.equal(stop.status, 0);
  assert.equal(stop.stdout, "");
  assert.equal(decision(runScript("guard-push.mjs", inSession("git push", repo.dir), env).stdout), "deny");
});

test("a background agent from an earlier turn neither binds nor closes the gate", (t) => {
  const repo = tempRepo({ branch: "feat/x" });
  t.after(repo.cleanup);
  const env = gateEnv(t);
  spawnSync(process.execPath, [path.join(SCRIPTS, "ship-gate.mjs"), "open", "session-1"], { env: { ...process.env, ...env } });
  const agent = { ...inSession("git status", repo.dir), prompt_id: "prompt-old", agent_id: "agent-1" };
  assert.equal(runScript("guard-push.mjs", agent, env).stdout, "");
  const ship = { ...inSession("git push -u origin HEAD", repo.dir), prompt_id: "prompt-ship" };
  assert.equal(runScript("guard-push.mjs", ship, env).stdout, "");
  const agentPush = { ...agent, tool_input: { command: "git push" } };
  assert.equal(decision(runScript("guard-push.mjs", agentPush, env).stdout), "deny");
  assert.equal(runScript("guard-push.mjs", ship, env).stdout, "", "the gate is still open for the ship turn");
});

test("ship-gate without a session id reports the gate closed", (t) => {
  const env = gateEnv(t);
  const result = spawnSync(process.execPath, [path.join(SCRIPTS, "ship-gate.mjs"), "open", "${CLAUDE_SESSION_ID}"], { encoding: "utf8", env: { ...process.env, ...env } });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^closed:/);
});

test("guard-push still asks before a push from main inside /flow:ship", (t) => {
  const repo = tempRepo();
  t.after(repo.cleanup);
  const env = gateEnv(t);
  spawnSync(process.execPath, [path.join(SCRIPTS, "ship-gate.mjs"), "open", "session-1"], { env: { ...process.env, ...env } });
  assert.equal(decision(runScript("guard-push.mjs", inSession("git push", repo.dir), env).stdout), "ask");
});

test("protect-files denies reading .env and allows ordinary files", () => {
  const denied = runScript("protect-files.mjs", { tool_name: "Read", tool_input: { file_path: "C:\\repo\\.env" } });
  assert.equal(decision(denied.stdout), "deny");
  const allowed = runScript("protect-files.mjs", { tool_name: "Edit", tool_input: { file_path: "C:\\repo\\src\\a.cs" } });
  assert.equal(allowed.stdout, "");
});

test("check-on-stop blocks on a failing check", (t) => {
  const repo = tempRepo();
  t.after(repo.cleanup);
  repo.write(".claude/flow.json", JSON.stringify({ check: `node -e "process.exit(2)"`, checkOn: [".cs"] }));
  repo.write("a.cs", "class A {}");
  const result = runScript("check-on-stop.mjs", { hook_event_name: "Stop", cwd: repo.dir, stop_hook_active: false });
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).decision, "block");
});

test("malformed input never blocks", () => {
  for (const script of ["guard-push.mjs", "protect-files.mjs", "check-on-stop.mjs", "notify.mjs", "merge-on-word.mjs"]) {
    for (const input of ["not json", "", "{}"]) {
      const result = runScript(script, input);
      assert.equal(result.status, 0, `${script} with ${JSON.stringify(input)}`);
      assert.equal(result.stdout, "", `${script} with ${JSON.stringify(input)}`);
    }
  }
});

test("hooks.json registers every script in exec form", () => {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "hooks", "hooks.json");
  const { hooks } = JSON.parse(fs.readFileSync(file, "utf8"));
  const commands = Object.values(hooks).flat().flatMap((group) => group.hooks);
  const scripts = commands.map((hook) => hook.args[0].replace("${CLAUDE_PLUGIN_ROOT}/scripts/", ""));
  assert.deepEqual(scripts.sort(), ["check-on-stop.mjs", "guard-push.mjs", "merge-on-word.mjs", "notify.mjs", "protect-files.mjs", "update-notice.mjs"]);
  for (const hook of commands) assert.equal(hook.command, "node");
});
