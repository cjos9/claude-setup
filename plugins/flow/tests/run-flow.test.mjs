import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { evaluateStop } from "../scripts/lib/check.mjs";
import { SCRIPTS, tempRepo } from "./helpers.mjs";

const runFlow = (cwd, which) => spawnSync(process.execPath, [path.join(SCRIPTS, "run-flow.mjs"), which], { cwd, encoding: "utf8" });

test("run-flow runs the configured command and passes its exit code on", (t) => {
  const repo = tempRepo();
  t.after(repo.cleanup);
  repo.write(".claude/flow.json", JSON.stringify({ check: 'node -e "process.exit(3)"', test: 'node -e "console.log(42)"' }));
  assert.equal(runFlow(repo.dir, "check").status, 3);
  const test = runFlow(repo.dir, "test");
  assert.equal(test.status, 0);
  assert.match(test.stdout, /42/);
});

test("run-flow explains a missing command and bad arguments", (t) => {
  const repo = tempRepo();
  t.after(repo.cleanup);
  repo.write(".claude/flow.json", JSON.stringify({ check: "node -v" }));
  const missing = runFlow(repo.dir, "test");
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /no "test" in \.claude\/flow\.json/);
  assert.equal(runFlow(repo.dir, "deploy").status, 2);
});

const marker = (name, code = 0) => `node -e "console.log('${name}-ran'); process.exit(${code})"`;

test("run-flow verify runs check, then test", (t) => {
  const repo = tempRepo();
  t.after(repo.cleanup);
  repo.write(".claude/flow.json", JSON.stringify({ check: marker("check"), test: marker("test") }));
  const result = runFlow(repo.dir, "verify");
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^check-ran$[\s\S]*^test-ran$/m);
});

test("run-flow verify stops at a red check", (t) => {
  const repo = tempRepo();
  t.after(repo.cleanup);
  repo.write(".claude/flow.json", JSON.stringify({ check: marker("check", 4), test: marker("test") }));
  const result = runFlow(repo.dir, "verify");
  assert.equal(result.status, 4);
  assert.doesNotMatch(result.stdout, /^test-ran$/m);
});

test("run-flow verify skips check when test already runs it", (t) => {
  const repo = tempRepo();
  t.after(repo.cleanup);
  repo.write(".claude/flow.json", JSON.stringify({ check: marker("check"), test: `${marker("check")} && ${marker("test")}` }));
  const result = runFlow(repo.dir, "verify");
  assert.equal(result.status, 0);
  assert.equal(result.stdout.match(/^check-ran$/gm).length, 1);
  assert.match(result.stdout, /flow check: skipped, test runs it/);
});

test("run-flow verify skips check when the stop hook found this state green", async (t) => {
  const repo = tempRepo();
  t.after(repo.cleanup);
  repo.write(".claude/flow.json", JSON.stringify({ check: marker("check"), checkOn: [".cs"], test: marker("test") }));
  repo.git("add", ".");
  repo.git("commit", "-q", "-m", "flow");
  repo.write("a.cs", "class A {}");
  assert.equal(await evaluateStop({ cwd: repo.dir }), null);
  const result = runFlow(repo.dir, "verify");
  assert.equal(result.status, 0);
  assert.doesNotMatch(result.stdout, /^check-ran$/m);
  assert.match(result.stdout, /flow check: skipped, green for this state/);
  repo.write("a.cs", "class A { int x; }");
  assert.match(runFlow(repo.dir, "verify").stdout, /^check-ran$/m, "a change since then runs it again");
});

test("run-flow verify without a test runs only check", (t) => {
  const repo = tempRepo();
  t.after(repo.cleanup);
  repo.write(".claude/flow.json", JSON.stringify({ check: marker("check") }));
  const result = runFlow(repo.dir, "verify");
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^check-ran$/m);
});

test("run-flow verify runs a check that test only contains as part of another command", (t) => {
  const repo = tempRepo();
  t.after(repo.cleanup);
  repo.write("lint.js", "console.log('check-ran')");
  repo.write("t.js", "console.log('test-ran')");
  repo.write(".claude/flow.json", JSON.stringify({ check: "node lint.js", test: "node lint.js --fix && node t.js" }));
  const result = runFlow(repo.dir, "verify");
  assert.equal(result.status, 0);
  assert.equal(result.stdout.match(/^check-ran$/gm).length, 2, "check ran on its own, then inside test");
});
