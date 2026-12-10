import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skill = (name, file = "SKILL.md") => fs.readFileSync(path.join(PLUGIN, "skills", name, file), "utf8");

test("skills call scripts that exist", () => {
  for (const name of ["ship", "setup-project", "update"]) {
    const scripts = [...skill(name).matchAll(/\$\{CLAUDE_SKILL_DIR\}\/\.\.\/\.\.\/scripts\/([\w-]+\.mjs)/g)].map(([, file]) => file);
    assert.ok(scripts.includes("forge.mjs"), `${name} asks forge.mjs`);
    for (const file of scripts) assert.ok(fs.existsSync(path.join(PLUGIN, "scripts", file)), `${name}: ${file}`);
  }
});

test("ship covers GitHub, GitLab with and without glab, and other forges, and merges only on the user's word", () => {
  const text = skill("ship");
  for (const needle of ["gh pr create", "glab mr create", "merge_request.create", "Never merge on your own", "write `merge`"]) assert.ok(text.includes(needle), needle);
  assert.doesNotMatch(text, /-o merge_request\.(auto_merge|merge_when_pipeline_succeeds)/);
});

test("flow skills work without superpowers and use its skills only when available", () => {
  for (const name of ["ship", "setup-project", "wsl", "update"]) {
    for (const line of skill(name).split("\n").filter((text) => text.includes("superpowers:"))) {
      assert.match(line, /superpowers:[\w-]+ if it is available/, `${name}: ${line}`);
    }
  }
});

test("setup-project reads the CI of any forge", () => {
  const text = skill("setup-project");
  for (const needle of [".github/workflows", ".gitlab-ci.yml"]) assert.ok(text.includes(needle), needle);
});

test("ship sets a project without flow.json up through setup-project's steps, in a commit of its own", () => {
  const text = skill("ship");
  const reference = /\$\{CLAUDE_SKILL_DIR\}\/\.\.\/(setup-project)\/SKILL\.md/.exec(text);
  assert.ok(reference, "ship points to setup-project's SKILL.md");
  assert.ok(fs.existsSync(path.join(PLUGIN, "skills", reference[1], "SKILL.md")));
  const steps = /steps (\d) to (\d)/.exec(text);
  assert.ok(steps, "ship names the setup steps it follows");
  const headings = [...skill("setup-project").matchAll(/^## (\d)\. (.+)$/gm)].map(([, number, title]) => [Number(number), title]);
  const followed = headings.filter(([number]) => number >= Number(steps[1]) && number <= Number(steps[2])).map(([, title]) => title);
  assert.deepEqual(followed, ["Learn the project", "Write CLAUDE.md", "Write .claude/settings.json and .claude/flow.json", "Ignore local files"]);
  assert.ok(text.includes("chore: set up Claude Code"), "the setup gets its own commit");
});

test("setup-project's .NET stack names both switches Microsoft.Testing.Platform needs for dotnet test", () => {
  const stacks = skill("setup-project", "stacks.md");
  const start = stacks.indexOf("## .NET");
  const end = stacks.indexOf("\n## ", start + 1);
  assert.ok(start >= 0 && end > start, "stacks.md has a .NET section followed by another");
  const dotnet = stacks.slice(start, end);
  for (const needle of ['"test": { "runner": "Microsoft.Testing.Platform" }', "<TestingPlatformDotnetTestSupport>true</TestingPlatformDotnetTestSupport>"]) {
    assert.ok(dotnet.includes(needle), needle);
  }
});

test("setup-project and ship count a test run that finds zero tests as red", () => {
  assert.ok(skill("setup-project").includes("A run that finds zero tests is a wrong command"), "setup-project");
  assert.ok(skill("ship").includes("a test run that found zero tests, stops shipping"), "ship");
});

test("ship opens the ship gate for its session when the user invokes it", () => {
  const text = skill("ship");
  assert.ok(text.includes('!`node "${CLAUDE_SKILL_DIR}/../../scripts/ship-gate.mjs" open "${CLAUDE_SESSION_ID}"`'));
  assert.match(text, /^disable-model-invocation: true$/m, "only the user starts ship, so only the user opens the gate");
});

test("ship finishes its review in the gate's turn, also when code-review runs in the background", () => {
  const text = skill("ship");
  assert.ok(text.includes("If it runs in the background, review the diff yourself in this turn"), "ship");
});

test("ship reviews a branch once and handles every finding in one pass", () => {
  const text = skill("ship");
  for (const needle of [
    "scripts/review-state.mjs", // the script, not the model, decides between full and incremental
    "invoke the `code-review` skill on `<base>...HEAD`", // against the remote's base, never a stale local one
    "don't invoke `code-review` again", // a later ship starts no new full review
    "git log --no-merges -p <since>..HEAD ^<base>", // a later ship checks only what is new, not what the base brought
    "uncommitted changes (`git diff HEAD`)", // nothing goes out unchecked
    "git show --remerge-diff <merge>", // a merge from the base branch is not new work
    "git range-diff <base> <since> HEAD", // neither is a rebase onto it
    "a review comment on the request", // human review requests are fixes too
    "review it with the `code-review` skill, limited to that range", // new work on a shipped branch gets the review agent
    "fix every real problem, also one that was there before the branch, nits included", // one pass fixes every real finding
    "list it under **Also fixed**", // fixes beyond the task stay visible
    "someone else's project", // contributions take only what the task needs
    "write the whole description back", // a late report never wipes the description
    "review-state.mjs pending`, with `--draft` when the branch has no request yet", // only ship's own drafts
    "run `review-state.mjs ready` and, if it answers `markReady: true`, `gh pr ready`", // are marked ready once pushed
    "start the title with `Draft: `", // GitLab without glab gets a draft too
  ]) assert.ok(text.includes(needle), needle);
  assert.doesNotMatch(text, /Full review: (pending|done)|last round/);
  assert.doesNotMatch(text, /follow-up|branch of its own/i, "no follow-ups or follow-up branches");
  assert.ok(text.includes("If that review runs in the background, review the range yourself as well and run `review-state.mjs pending`"), "an incremental background review is not recorded as done");
});

test("ship records the review after the last commit, so it covers what is pushed", () => {
  const text = skill("ship");
  const commit = text.indexOf("## 5. Commit");
  assert.ok(commit > 0);
  assert.ok(text.indexOf("review-state.mjs done", commit) > commit);
});

test("wsl stays out of the slash menu: Claude loads it when a Linux-only command comes up", () => {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(skill("wsl"))?.[1] ?? "";
  assert.match(frontmatter, /^user-invocable:\s*false\s*$/m);
  assert.doesNotMatch(frontmatter, /^disable-model-invocation:/m, "Claude must still be able to load it");
});

test("update runs only when the user starts it, asks first and installs through update.mjs", () => {
  const text = skill("update");
  assert.match(text, /^disable-model-invocation: true$/m);
  for (const needle of ['update.mjs" status', 'update.mjs" apply', "restart Claude Code"]) assert.ok(text.includes(needle), needle);
  assert.ok(text.indexOf("Ask") < text.indexOf('update.mjs" apply'), "it asks before it installs");
  for (const reason of ["up-to-date", "local-changes", "local-commits", "not-on-release", "fetch-failed", "no-repo"]) assert.ok(text.includes(`\`${reason}\``), reason);
  assert.ok(text.includes('cd "<repo>" && gh release view'), "release notes come from the claude-setup checkout, not the current project");
  assert.match(text, /step is `install`.*installer again/s);
});
