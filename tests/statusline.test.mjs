import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { weekdayClock } from "../template/statusline.mjs";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "template", "statusline.mjs");

test("the weekday of the 7-day reset follows the locale", () => {
  const monday = new Date(2026, 8, 28, 9, 5);
  assert.equal(weekdayClock(monday, "en-US"), "Mon 09:05");
  assert.equal(weekdayClock(monday, "de-DE"), "Mo 09:05");
});

test("run as a script, it prints the status line", () => {
  const input = JSON.stringify({ model: { display_name: "Opus" }, rate_limits: { seven_day: { used_percentage: 10, resets_at: 1790000000 } } });
  const result = spawnSync(process.execPath, [SCRIPT], { input, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Opus/);
  assert.match(result.stdout, /7d .*10%/);
});

const render = (data) => {
  const result = spawnSync(process.execPath, [SCRIPT], { input: JSON.stringify(data), encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};

test("context usage shows the auto-compact progress and the tokens in context, not the full window", () => {
  const out = render({ context_window: { used_percentage: 60, total_input_tokens: 360000, context_window_size: 1000000 } });
  assert.match(out, /60%/);
  assert.match(out, /\(360k\)/);
  assert.doesNotMatch(out, /1M/, "used_percentage counts against the auto-compact window, so 1M would not match it");
});

test("context tokens come from current_usage when it is present, else from total_input_tokens", () => {
  const usage = { input_tokens: 1000, cache_creation_input_tokens: 2000, cache_read_input_tokens: 7000 };
  assert.match(render({ context_window: { used_percentage: 5, current_usage: usage } }), /\(10k\)/);
  assert.match(render({ context_window: { used_percentage: 5, current_usage: usage, total_input_tokens: 2100000 } }), /\(10k\)/);
});

test("an empty context shows no token detail, also when current_usage is null or zero after /compact", () => {
  const zeros = { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  for (const context_window of [
    { used_percentage: 0, total_input_tokens: 0 },
    { used_percentage: 0, current_usage: null, total_input_tokens: 360000 },
    { used_percentage: 0, current_usage: zeros },
  ]) {
    assert.doesNotMatch(render({ context_window }), /\(\d/, JSON.stringify(context_window));
  }
});

test("token counts that round to 1000k show as 1M", () => {
  assert.match(render({ context_window: { used_percentage: 99, total_input_tokens: 999600 } }), /\(1M\)/);
});
