#!/usr/bin/env node
// UserPromptSubmit hook: when the whole prompt is the word merge, opens the session's merge gate
// for this turn and hands Claude the merge steps from skills/ship/merge.md. guard-push then lets
// the plain merge through without asking. Every other prompt passes untouched.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runHook } from "./lib/hook-io.mjs";
import { isMergeWord, mergeContext } from "./lib/merge-word.mjs";
import { openGate } from "./lib/ship-gate.mjs";

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

await runHook(async (input) => {
  if (!isMergeWord(input.prompt)) return null;
  // Without a session id no gate opens: guard-push then asks before the merge.
  openGate(input.session_id, { kind: "merge", promptId: input.prompt_id });
  const steps = fs.readFileSync(path.join(PLUGIN_ROOT, "skills", "ship", "merge.md"), "utf8");
  return mergeContext(steps.replaceAll("${CLAUDE_PLUGIN_ROOT}", PLUGIN_ROOT));
});
