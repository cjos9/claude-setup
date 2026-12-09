# Update notice and /flow:update Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tell users at session start that a newer release tag of claude-setup exists, and let `/flow:update` install it after a yes.

**Architecture:** A pure library `plugins/flow/scripts/lib/update.mjs` holds version logic and git steps. A SessionStart hook reads a cache and, when it is older than a day, refreshes it in a detached process. A CLI `update.mjs` (`status`, `apply <tag>`) does the update; the skill `update` drives the dialog. The installer records the checkout path in `installed.json`.

**Tech Stack:** Node ESM without dependencies, `node:test`, git.

**Spec:** `docs/superpowers/specs/2026-12-09-update-notice-design.md`

## Global Constraints

- Hooks and scripts are dependency-free Node ESM; hook errors fail open (exit 0, no stdout).
- Runs on Windows, macOS and Linux; tests inject the platform, never read `process.platform` for logic under test.
- Only plain `vMAJOR.MINOR.PATCH` tags count as releases.
- Cache max age: 24 hours. Opt-out: `FLOW_UPDATE_CHECK=off`.
- git calls that reach the network run with `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never` and a time limit of 30 s.
- State files live in `~/.claude/claude-setup/`; `FLOW_STATE_DIR` overrides the folder (tests).
- Nothing personal in code, tests or docs (no user names, hosts, paths).
- README describes what exists, no history or justification.

## Review Focus

- A corrupt or half-written `update-check.json` reads as missing and triggers a refresh, never a crash (Task 1 test).
- `v1.10.0` is newer than `v1.9.0`; `v2.0.0-rc1` and `release-3` are ignored (Task 1 test).
- A remote that needs credentials or is offline: refresh ends within the time limit, writes `checkedAt`, no prompt (Task 2 test with an unreachable remote URL).
- Local changes appear between `status` and `apply`: `apply` refuses and the checkout stays on the old tag (Task 2 test).
- `installed.json` names a `repo` that no longer exists: no notice, exit 0 (Task 3 test).

---

### Task 1: Release version logic and cache

**Files:**
- Create: `plugins/flow/scripts/lib/update.mjs`
- Test: `plugins/flow/tests/update.test.mjs`

**Interfaces:**
- Produces:
  - `parseRelease(tag: string) -> [number, number, number] | null` (strict `/^v(\d+)\.(\d+)\.(\d+)$/`)
  - `compareReleases(a: string, b: string) -> number` (negative, 0, positive; both valid releases)
  - `latestRelease(lsRemoteOutput: string) -> string | null` (lines `<sha>\trefs/tags/<tag>`)
  - `isStale(cache: object | null, now: number, maxAgeMs = 86400000) -> boolean` (true for null, missing or non-numeric `checkedAt`)
  - `noticeText(current: string, latest: string | null) -> string | null`
  - `stateDir(env = process.env) -> string` (`env.FLOW_STATE_DIR` or `~/.claude/claude-setup`)
  - `readJsonFile(file: string) -> any | null` (null for missing or unparsable)
  - `writeJsonFile(file: string, value: any) -> void` (temp file + rename)
  - `CACHE_FILE = "update-check.json"`, `INSTALLED_FILE = "installed.json"`

- [ ] **Step 1: Write the failing tests**

```js
test("only plain vMAJOR.MINOR.PATCH tags are releases", () => {
  assert.deepEqual(parseRelease("v1.10.0"), [1, 10, 0]);
  for (const tag of ["v2.0.0-rc1", "release-3", "1.2.3", "v1.2", "v1.2.0-3-gabc1234", "v1.2.0-dirty"]) assert.equal(parseRelease(tag), null, tag);
});
test("releases compare numerically", () => {
  assert.ok(compareReleases("v1.10.0", "v1.9.0") > 0);
  assert.equal(compareReleases("v1.2.0", "v1.2.0"), 0);
});
test("the highest release wins among ls-remote lines, others are ignored", () => {
  const out = "a\trefs/tags/v1.9.0\nb\trefs/tags/v1.10.0\nc\trefs/tags/v2.0.0-rc1\nd\trefs/tags/nightly\n";
  assert.equal(latestRelease(out), "v1.10.0");
  assert.equal(latestRelease(""), null);
});
test("a cache is stale when missing, malformed or older than a day", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  assert.equal(isStale(null, now), true);
  assert.equal(isStale({ checkedAt: "x" }, now), true);
  assert.equal(isStale({ checkedAt: now - 86400000 - 1 }, now), true);
  assert.equal(isStale({ checkedAt: now - 1000 }, now), false);
});
test("the notice names both versions, a major release says so, no newer release gives none", () => {
  assert.equal(noticeText("v1.2.0", "v1.3.0"), "claude-setup v1.3.0 is available (installed v1.2.0): /flow:update");
  assert.match(noticeText("v1.2.0", "v2.0.0"), /^claude-setup v2\.0\.0 is available \(installed v1\.2\.0\): \/flow:update\. Major release: read what you have to do in its release notes\.$/);
  assert.equal(noticeText("v1.3.0", "v1.3.0"), null);
  assert.equal(noticeText("v1.3.0", null), null);
});
test("a corrupt cache file reads as null", (t) => { /* write "{not json" to a temp file, assert readJsonFile(file) === null; missing file too */ });
```

- [ ] **Step 2: Run** `node --test plugins/flow/tests/update.test.mjs` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement the functions above in `lib/update.mjs`.** The major notice is the minor text plus `. Major release: read what you have to do in its release notes.`
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat(flow): add release version logic for the update notice`

### Task 2: git steps (current release, refresh, status, apply)

**Files:**
- Modify: `plugins/flow/scripts/lib/update.mjs`
- Modify: `plugins/flow/scripts/lib/forge.mjs` (export `pickRemote`)
- Test: `plugins/flow/tests/update.test.mjs`

**Interfaces:**
- Consumes: Task 1 functions; `pickRemote(git)` from `lib/forge.mjs` (now exported).
- Produces:
  - `gitRunner(repo: string) -> (...args) => { ok, stdout, stderr }` (spawnSync git `-C repo`, env with `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`, timeout 30000, `windowsHide`)
  - `currentRelease(git) -> string | null` (`describe --tags --match v[0-9]* --dirty`, then `parseRelease`)
  - `refreshCache(repo: string, dir: string, { git = gitRunner(repo), now = Date.now() } = {}) -> { checkedAt, latest }` (`ls-remote --tags --refs <remote>`; writes the cache; on failure `latest` keeps the old cache value or null)
  - `updateStatus(repo: string, { git } = {}) -> { repo, current, latest, canUpdate, reason }` (`fetch --tags --quiet <remote>`, then the highest local release tag via `tag --list v*`; `reason` is one of `"no-repo"`, `"not-on-release"`, `"local-changes"`, `"up-to-date"`, `null`)
  - `applyUpdate(repo: string, tag: string, { git, runInstaller } = {}) -> { ok, step, output }` (re-checks status; `checkout --quiet <tag>`; `runInstaller(repo)` defaults to `spawnSync(process.execPath, [repo/scripts/install.mjs], { stdio: "inherit" })`; `step` names the failed step: `"status"`, `"checkout"`, `"install"`)

- [ ] **Step 1: Write the failing tests**, with a helper that makes a bare remote and a clone (`tempRepo` from `helpers.mjs`, `git init --bare`, push tags):
  - `currentRelease` gives `v1.0.0` on the tag, null after a new commit, null with an uncommitted change (`-dirty`).
  - `refreshCache` writes `{ checkedAt: now, latest: "v1.1.0" }` after the remote got `v1.1.0`.
  - `refreshCache` with the remote URL set to a path that does not exist returns within 30 s, writes `checkedAt`, keeps the old `latest`.
  - `updateStatus` gives `canUpdate: true, current: "v1.0.0", latest: "v1.1.0", reason: null`; on a branch `reason: "not-on-release"`; with a modified tracked file `reason: "local-changes"`; on the newest tag `reason: "up-to-date"`; for a missing folder `reason: "no-repo"`.
  - `applyUpdate(repo, "v1.1.0", { runInstaller: () => ({ status: 0 }) })` leaves `currentRelease` at `v1.1.0`, `ok: true`.
  - `applyUpdate` after a tracked file was modified returns `{ ok: false, step: "status" }` and the checkout stays at `v1.0.0`; the installer stub is not called.
  - `applyUpdate` with an installer stub returning status 1 returns `{ ok: false, step: "install" }`.
- [ ] **Step 2: Run** `node --test plugins/flow/tests/update.test.mjs` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the functions; export `pickRemote` from `lib/forge.mjs` unchanged.
- [ ] **Step 4: Run** `node --test plugins/flow/tests/update.test.mjs plugins/flow/tests/forge.test.mjs` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(flow): check and apply claude-setup release updates`

### Task 3: SessionStart hook

**Files:**
- Create: `plugins/flow/scripts/update-notice.mjs`
- Modify: `plugins/flow/hooks/hooks.json` (add `SessionStart`, matcher `startup`, `node ${CLAUDE_PLUGIN_ROOT}/scripts/update-notice.mjs`, timeout 15)
- Test: `plugins/flow/tests/update.test.mjs`

**Interfaces:**
- Consumes: Task 1 and 2 functions.
- Produces: hook stdout `{"systemMessage": "<noticeText>"}` or nothing; `node update-notice.mjs --refresh` refreshes the cache without reading stdin.

Behavior: off when `FLOW_UPDATE_CHECK=off`; `repo` from `<stateDir>/installed.json`, absent or missing folder → nothing; `currentRelease` null → nothing; cache stale → spawn `process.execPath [thisFile, "--refresh"]` with `detached: true, stdio: "ignore", windowsHide: true`, `unref()`; then print the notice from the cache (if any).

- [ ] **Step 1: Write the failing tests** (run the hook with `runScript` and `env: { FLOW_STATE_DIR: dir }`):
  - fresh cache `latest: "v1.1.0"`, checkout on `v1.0.0` → stdout JSON `systemMessage` equals `noticeText("v1.0.0", "v1.1.0")`.
  - same with `FLOW_UPDATE_CHECK: "off"` → empty stdout.
  - checkout with an uncommitted change → empty stdout.
  - `installed.json` without `repo`, and with a `repo` folder that does not exist → empty stdout, status 0.
  - stale cache, remote has `v1.1.0` → status 0 at once, and within 10 s (poll every 100 ms) the cache file holds `latest: "v1.1.0"`.
  - input `"not json"` → status 0, empty stdout.
  - `hooks.json` has a SessionStart entry pointing to `update-notice.mjs`, and that file exists.
- [ ] **Step 2: Run** `node --test plugins/flow/tests/update.test.mjs` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement** `update-notice.mjs` with `runHook` from `lib/hook-io.mjs`; `--refresh` mode calls `refreshCache` and exits 0 on any error.
- [ ] **Step 4: Run** `node --test plugins/flow/tests/update.test.mjs plugins/flow/tests/hooks-e2e.test.mjs` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(flow): show a notice at session start when a newer claude-setup release exists`

### Task 4: `update.mjs` CLI and the `update` skill

**Files:**
- Create: `plugins/flow/scripts/update.mjs`
- Create: `plugins/flow/skills/update/SKILL.md`
- Modify: `plugins/flow/tests/skills.test.mjs`
- Test: `plugins/flow/tests/update.test.mjs`

**Interfaces:**
- Consumes: `updateStatus`, `applyUpdate`, `stateDir`, `readJsonFile`, `CACHE_FILE`, `INSTALLED_FILE`.
- Produces: `node update.mjs status` prints the `updateStatus` JSON (repo from `installed.json`), exit 0; `node update.mjs apply <tag>` exits 0 on success, removes the cache file, else prints `update stopped at <step>: <output>` to stderr and exits 1; a tag that is not a release → usage, exit 2.

Skill frontmatter: `name: update`, a description naming what it does, `disable-model-invocation: true`. Body steps:
1. Run `node "${CLAUDE_SKILL_DIR}/../../scripts/update.mjs" status`. If `canUpdate` is false, explain the `reason` in one line and stop (`not-on-release`: the checkout follows a branch or has commits past a tag; update it with git yourself).
2. Show what changes: in `repo`, `gh release view <latest> --json body --jq .body` or `glab release view <latest>` when `node "${CLAUDE_SKILL_DIR}/../../scripts/forge.mjs"` names a signed-in CLI; else `git -C <repo> log --oneline <current>..<latest>`. For a new major version, say first that the release asks the user to act and show those notes.
3. Ask yes or no (AskUserQuestion when available). On no, stop.
4. Run `node "${CLAUDE_SKILL_DIR}/../../scripts/update.mjs" apply <latest>` and show its output. On failure show the step and stop.
5. Tell the user to restart Claude Code; profile and team repositories are not pulled (`git pull` there if they use them).

- [ ] **Step 1: Write the failing tests:** CLI `status` against a temp repo prints `canUpdate: true`; `apply v1.1.0` in a temp repo whose committed `scripts/install.mjs` is a stub (`console.log("stub installer")`) exits 0, prints `stub installer`, the cache file is gone; `apply nightly` exits 2. In `skills.test.mjs`, add `"update"` to the scripts-exist and superpowers loops, and assert the skill has `disable-model-invocation: true` and contains `update.mjs" status` and `update.mjs" apply`.
- [ ] **Step 2: Run** `node --test plugins/flow/tests/update.test.mjs plugins/flow/tests/skills.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the CLI and write the skill.
- [ ] **Step 4: Run** the same command, then `claude plugin validate plugins/flow` — Expected: PASS, validation passes.
- [ ] **Step 5: Commit** `feat(flow): add /flow:update to install the newest claude-setup release`

### Task 5: Installer records the checkout

**Files:**
- Modify: `scripts/install.mjs` (the `writeJson(path.join(stateDir, INSTALLED), …)` call and the `INSTALLED` comment)
- Test: `tests/install.test.mjs`

**Interfaces:**
- Produces: `installed.json` field `repo` = the absolute path of the checkout the installer runs from (`REPO`).

- [ ] **Step 1: Write the failing test** `installed.json records the checkout the installer runs from`: after `box.run([])`, `box.json("claude-setup/installed.json").repo` equals `ROOT`.
- [ ] **Step 2: Run** `node --test tests/install.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Add `repo: REPO`** to the written object.
- [ ] **Step 4: Run** `node --test` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(installer): record the checkout path for the update notice`

### Task 6: Docs, end-to-end check, cleanup

**Files:**
- Modify: `README.md` (Versions: the notice and `/flow:update`; the flow skills/commands table; Environment variables: `FLOW_UPDATE_CHECK=off`)
- Delete: `docs/superpowers/specs/2026-12-09-update-notice-design.md`, this plan

- [ ] **Step 1: Write the README parts.** Versions: on a release checkout, sessions show `claude-setup vX is available …` once a newer tag exists (checked at most once a day in the background); `/flow:update` shows the changes, asks, checks out the tag, runs the installer; then restart. Checkouts on `main`, a branch or with local changes get no notice.
- [ ] **Step 2: Run** `node plugins/flow/scripts/run-flow.mjs test` — Expected: exit 0.
- [ ] **Step 3: Check the open spec point:** confirm in the Claude Code hooks reference (code.claude.com/docs/en/hooks) that a SessionStart hook's `systemMessage` is shown to the user. If it is not, switch the hook output to `hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "Tell the user once, in your first reply: <notice>" }` and adjust the Task 3 test. Either way, ask the user to confirm the line once in a real session after installing the branch, and note the result in the PR.
- [ ] **Step 4: Delete** the spec and this plan.
- [ ] **Step 5: Commit** `docs: describe the update notice and /flow:update` (the deletion goes into the same commit or a `chore:` commit of its own).
