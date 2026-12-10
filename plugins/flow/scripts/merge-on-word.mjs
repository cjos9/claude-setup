#!/usr/bin/env node
// UserPromptSubmit hook: when the whole prompt is the word merge, opens the session's merge gate
// for this turn and hands Claude the merge steps from skills/ship/merge.md. guard-push then lets
// the plain merge through without asking; the turn's first shell call binds the gate to its prompt.
// Every other prompt closes a merge gate left open (an interrupted merge turn) and passes untouched.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runHook } from "./lib/hook-io.mjs";
import { isMergeWord, mergeContext } from "./lib/merge-word.mjs";
import { closeGate, openGate } from "./lib/ship-gate.mjs";

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

await runHook(async (input) => {
  if (!isMergeWord(input.prompt)) {
    closeGate(input.session_id, { kind: "merge" });
    return null;
  }
  const steps = fs.readFileSync(path.join(PLUGIN_ROOT, "skills", "ship", "merge.md"), "utf8");
  // Without a session id no gate opens: guard-push then asks before the merge.
  openGate(input.session_id, { kind: "merge" });
  return mergeContext(steps.replaceAll("${CLAUDE_PLUGIN_ROOT}", PLUGIN_ROOT));
});
