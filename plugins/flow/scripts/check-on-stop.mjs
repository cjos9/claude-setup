#!/usr/bin/env node
// Stop hook: when the project defines a check in .claude/flow.json and relevant code changed,
// run it and keep Claude working until it passes. Each failing state blocks once.
// When Claude may stop, the turn ends and so does /flow:ship: the session's ship and merge gates close.
import { runHook } from "./lib/hook-io.mjs";
import { evaluateStop } from "./lib/check.mjs";
import { closeGate } from "./lib/ship-gate.mjs";

await runHook(async (input) => {
  let output = null;
  try {
    output = await evaluateStop(input);
    return output;
  } finally {
    // Also when the check throws: only a block keeps the turn, and with it the gate, going.
    if (!output) {
      closeGate(input.session_id);
      closeGate(input.session_id, { kind: "merge" });
    }
  }
});
