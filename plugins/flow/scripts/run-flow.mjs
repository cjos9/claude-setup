#!/usr/bin/env node
// Runs .claude/flow.json's check or test the way the stop hook does (runIn included), with live
// output. Usage, from anywhere inside the repository: node run-flow.mjs check|test|verify
// verify runs check, then test, and skips check when test already runs it or when the stop hook
// found the current state green.
import { spawnSync } from "node:child_process";
import { commandSpec, fingerprint, loadFlowConfig, readMachine, readState, relevantChanges, repoRoot } from "./lib/check.mjs";
import { splitShellCommands } from "./lib/push-rules.mjs";

const which = process.argv[2];
if (!["check", "test", "verify"].includes(which)) {
  console.error("usage: run-flow.mjs check|test|verify");
  process.exit(2);
}
const root = repoRoot(process.cwd());
const config = root ? loadFlowConfig(root) : null;
if (!config || (which !== "verify" && !config[which])) {
  console.error(`run-flow: no "${which === "verify" ? "check" : which}" in .claude/flow.json`);
  process.exit(2);
}

function run(name) {
  const command = config[name];
  const spec = commandSpec(command, { runIn: config.runIn, root, machine: readMachine() });
  console.log(`flow ${name}: ${command}${spec.file === "wsl.exe" ? ` (in WSL ${spec.args[1]})` : ""}`);
  return spawnSync(spec.file, spec.args, { cwd: root, shell: spec.shell, stdio: "inherit" }).status ?? 1;
}

function checkSkipReason() {
  if (config.test && splitShellCommands(config.test).includes(config.check.trim())) return "test runs it";
  const files = relevantChanges(root, config.checkOn);
  if (files.length > 0 && readState(root).lastGreen === fingerprint(root, files, config)) return "green for this state";
  return null;
}

if (which !== "verify") process.exit(run(which));
const skip = checkSkipReason();
if (skip) console.log(`flow check: skipped, ${skip}`);
else {
  const status = run("check");
  if (status !== 0) process.exit(status);
}
process.exit(config.test ? run("test") : 0);
