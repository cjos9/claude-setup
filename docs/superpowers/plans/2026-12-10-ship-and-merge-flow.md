# Ship and Merge Flow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One branch per issue with all finds fixed on it, and a merge the user triggers by sending the single message `merge`.

**Architecture:** The ship gate module gains a second gate kind, `merge`. A new `UserPromptSubmit` hook opens that gate on an exact `merge` and injects the merge steps from a markdown file. guard-push answers `allow` for plain merges while the merge gate is open. `review-state` binds `done` to the reviewed commit, so a merge only follows a review of the current HEAD. Skill, template rules and README follow.

**Tech Stack:** Dependency-free Node ESM, `node:test`, Claude Code plugin hooks.

**Spec:** `docs/superpowers/specs/2026-12-10-ship-and-merge-flow-design.md`

## Global Constraints

- Hooks fail open: on any error exit 0 with no stdout (`runHook` in `lib/hook-io.mjs` already does this).
- Code runs on Windows, macOS and Linux; inject the platform in tests instead of reading `process.platform`.
- Every guard change gets a test in `plugins/flow/tests`.
- README describes what exists; no history or justification sentences.
- Commit rules: Conventional Commits in English, small commits that each build, no co-author trailer.
- Work on branch `chore/setup-friction`. Test command: `node --test` (exit code 0). Plugin check: `claude plugin validate .` and `claude plugin validate plugins/flow`.

## Review Focus

1. A prompt that only resembles `merge` (`merge it`, `don't merge`, `merge?`, `merge.`, a multi-line prompt): no gate, no context. Pinned in Task 2.
2. A compound command that hides a risky action next to the merge (`gh pr merge 5 --merge && git push --force`, `gh pr merge 5 && git push origin main`): still `ask`. Pinned in Task 3.
3. The merge gate from an earlier turn or another session (the user wrote `merge`, the turn ended, a later prompt merges): `ask`. Pinned in Tasks 1 and 3.
4. A subagent in the merge turn: it may not bind or open the gate (readOnly, like the ship gate). Pinned in Task 3.
5. A commit after `review-state done` (fixes committed after the review): `coversHead` false, so the merge steps stop. Pinned in Task 4.

---

### Task 1: Merge gate kind

**Files:**
- Modify: `plugins/flow/scripts/lib/ship-gate.mjs`
- Modify: `plugins/flow/scripts/check-on-stop.mjs`
- Test: `plugins/flow/tests/ship-gate.test.mjs`, `plugins/flow/tests/hooks-e2e.test.mjs`

**Interfaces:**
- Produces: `openGate(sessionId, { kind = "ship", promptId, dir, now })`, `closeGate(sessionId, { kind = "ship", dir })`, `isGateOpen(sessionId, { kind = "ship", promptId, readOnly, dir, now, ttlMs })`. Kind `"ship"` keeps the file `<session>.json`; kind `"merge"` uses `<session>.merge.json`. `openGate` with a non-empty `promptId` writes the gate already bound (`{ opened, prompt }`). Unknown kinds: `openGate` returns false, `isGateOpen` false.

- [ ] **Step 1: Write the failing tests** in `ship-gate.test.mjs`:
  - `test("the merge gate is separate from the ship gate")`: `openGate("s1", { dir, kind: "merge" })`; `isGateOpen("s1", { dir, kind: "merge" })` true; `isGateOpen("s1", { dir })` false; `closeGate("s1", { dir, kind: "merge" })` → `isGateOpen(..., kind: "merge")` false.
  - `test("a gate opened with a prompt id is bound to that prompt")`: `openGate("s1", { dir, kind: "merge", promptId: "p1" })`; `isGateOpen("s1", { dir, kind: "merge", promptId: "p1", readOnly: true })` true (bound already, so readOnly passes); `isGateOpen("s1", { dir, kind: "merge", promptId: "p2" })` false; afterwards `promptId: "p1"` false too (a later prompt closes it).
  - In `hooks-e2e.test.mjs`, `test("the stop hook closes the merge gate too")`: open both kinds for `session-1` with `FLOW_SHIP_GATE_DIR` from `gateEnv(t)`, run `check-on-stop.mjs` in a repo without flow.json, then both `isGateOpen` (with that dir) are false.
- [ ] **Step 2: Run** `node --test plugins/flow/tests/ship-gate.test.mjs plugins/flow/tests/hooks-e2e.test.mjs`. Expected: the three new tests FAIL.
- [ ] **Step 3: Implement** the `kind` option in `gateFile` and the three functions, and `promptId` in `openGate`. In `check-on-stop.mjs`, where it calls `closeGate(input.session_id)`, also call `closeGate(input.session_id, { kind: "merge" })`. Update the module's header comment to name both gates.
- [ ] **Step 4: Run** the same command. Expected: PASS, and `node --test` exit 0.
- [ ] **Step 5: Commit** `feat(flow): add a merge gate next to the ship gate`.

### Task 2: The `merge` word hook

**Files:**
- Create: `plugins/flow/scripts/merge-on-word.mjs`
- Create: `plugins/flow/scripts/lib/merge-word.mjs`
- Create: `plugins/flow/skills/ship/merge.md`
- Modify: `plugins/flow/hooks/hooks.json`
- Test: `plugins/flow/tests/merge-word.test.mjs` (new), `plugins/flow/tests/hooks-e2e.test.mjs`

**Interfaces:**
- Consumes: `openGate(sessionId, { kind: "merge", promptId })` from Task 1.
- Produces: `isMergeWord(prompt: unknown) -> boolean` in `lib/merge-word.mjs`; `mergeContext(steps: string) -> string` (the hook's JSON line: `{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":<text>}}`, where the text starts with `flow: the user wrote merge. Merge the current branch's request now, following these steps:` and then `steps`).

- [ ] **Step 1: Write the failing tests** in `merge-word.test.mjs`:
  - `test("only the exact word merge counts")`: true for `"merge"`, `" Merge "`, `"MERGE\n"`; false for `"merge it"`, `"don't merge"`, `"merge?"`, `"merge."`, `"mergen"`, `"merge\nnow"`, `""`, `undefined`, `42`.
  - `test("the merge steps cover checks, review, unpushed work, strategy, worktrees and refusals")`: read `skills/ship/merge.md`; it includes `gh pr checks`, `glab ci status`, `review-state.mjs`, `coversHead`, `--merge`, `--auto-merge=false`, `--admin`, `worktree`, `git pull --ff-only`, and the phrase `counts as passed` (no CI).
  - In `hooks-e2e.test.mjs`, `test("merge opens the merge gate for its turn and tells Claude the steps")`: run `merge-on-word.mjs` with `{ hook_event_name: "UserPromptSubmit", prompt: "merge", session_id: "session-1", prompt_id: "p1", cwd }` and `gateEnv(t)`; stdout parses, `hookSpecificOutput.additionalContext` contains `gh pr checks`; `isGateOpen("session-1", { kind: "merge", promptId: "p1", dir })` true. With `prompt: "merge it"`: stdout `""` and no gate file.
  - Update the existing test that lists the hook scripts (`hooks-e2e.test.mjs`, the `deepEqual(scripts.sort(), [...])` assertion) to include `merge-on-word.mjs`.
- [ ] **Step 2: Run** `node --test plugins/flow/tests/merge-word.test.mjs plugins/flow/tests/hooks-e2e.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement.**
  - `isMergeWord`: `typeof prompt === "string" && prompt.trim().toLowerCase() === "merge"`.
  - `merge-on-word.mjs` (`runHook`): if not `isMergeWord(input.prompt)` return null; `openGate(input.session_id, { kind: "merge", promptId: input.prompt_id })`; read `../skills/ship/merge.md` relative to the script (`fileURLToPath(import.meta.url)`); return `mergeContext(text)`. No session id: still return the context (the guard will then ask, which is the safe fallback).
  - `merge.md`: the spec's steps 1 to 7 of section 3 in the skill's imperative style: find the request; checks green (no CI at all counts as passed, skipped and neutral count as passed, pending or red stop); `node "<plugin>/scripts/review-state.mjs"` must show `review` `done` and `coversHead` true, else tell the user to run `/flow:ship` and stop; uncommitted or unpushed work stops; merge `gh pr merge <n> --merge` (main checkout: add `--delete-branch`; worktree: delete the remote branch with `gh api -X DELETE repos/{owner}/{repo}/git/refs/heads/<branch>`), GitLab `glab mr merge <n> --auto-merge=false --remove-source-branch --yes`, the project CLAUDE.md's strategy wins; a refusal is reported, never `--admin`, never another strategy; then `git switch <default>`, `git pull --ff-only`, delete the local branch (main checkout only; in a worktree tell the user it can be closed); report in one line. The review-state path: write it as `${CLAUDE_PLUGIN_ROOT}/scripts/review-state.mjs` and have the hook replace `${CLAUDE_PLUGIN_ROOT}` with the plugin root it computes, so Claude gets an absolute path.
  - `hooks.json`: add `"UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/merge-on-word.mjs"], "timeout": 15 }] }]`.
- [ ] **Step 4: Run** the same command, then `node --test` and `claude plugin validate plugins/flow`. Expected: PASS, exit 0.
- [ ] **Step 5: Commit** `feat(flow): open the merge gate when the user writes merge`.

### Task 3: guard-push allows merges through the open merge gate

**Files:**
- Modify: `plugins/flow/scripts/lib/push-rules.mjs`
- Modify: `plugins/flow/scripts/guard-push.mjs`
- Test: `plugins/flow/tests/push-rules.test.mjs`, `plugins/flow/tests/hooks-e2e.test.mjs`

**Interfaces:**
- Consumes: `isGateOpen(sessionId, { kind: "merge", promptId, readOnly })` from Task 1.
- Produces: `assessCommand(command, { ..., allowMerge = false })`. With `allowMerge: true`, `gh pr merge` and `glab mr merge|accept` return null unless they carry `--auto`, `--admin` or an enabled `--auto-merge`; the REST merge endpoints (`pulls/<n>/merge`, `merge_requests/<n>/merge`) return null too. Everything else is assessed as before. `assessCommand(cmd, { allowMerge: true })` without a merge in it equals `assessCommand(cmd)`.

- [ ] **Step 1: Write the failing tests** in `push-rules.test.mjs`:
  - `test("allowMerge lets plain merges through")`: null for `gh pr merge 5 --merge`, `gh pr merge --merge --delete-branch`, `glab mr merge 5 --auto-merge=false --remove-source-branch --yes`, `gh api -X PUT repos/o/r/pulls/5/merge` with `{ ...on("feat/x"), allowMerge: true }`.
  - `test("allowMerge keeps auto-merge, admin and other risks asking")`: truthy for `gh pr merge 5 --auto`, `gh pr merge 5 --admin`, `glab mr merge 5 --auto-merge`, `gh pr merge 5 --merge && git push --force`, `gh pr merge 5 && git push origin main`, `gh release create v1`.
  - `test("gh pr merge --auto and --admin ask with their own reason")` (without allowMerge): reasons match `/automatically/` and `/admin/`.
  - In `hooks-e2e.test.mjs`:
    - `test("an open merge gate allows a plain merge without asking")`: open the merge gate for `session-1` bound to `p1`; `guard-push.mjs` with `gh pr merge 5 --merge`, `session_id: "session-1"`, `prompt_id: "p1"` → `permissionDecision` `allow`.
    - `test("a closed, foreign or later merge gate still asks")`: no gate → `ask`; gate of `session-2` → `ask`; gate bound to `p1`, call with `p2` → `ask`.
    - `test("a subagent does not bind the merge gate")`: unbound merge gate (opened without prompt id), call with `agent_id: "a1"` → `ask`.
    - `test("the merge gate does not open pushes")`: open merge gate, `gh pr merge 5 && git push -u origin HEAD` on `feat/x` with ship gate closed → `deny` (ship rule).
- [ ] **Step 2: Run** `node --test plugins/flow/tests/push-rules.test.mjs plugins/flow/tests/hooks-e2e.test.mjs`. Expected: new tests FAIL.
- [ ] **Step 3: Implement.**
  - push-rules: add `--auto` and `--admin` checks for `gh pr merge` (reasons: `gh pr merge --auto merges automatically once checks pass, which may deploy`, `gh pr merge --admin bypasses branch protection`); thread `allowMerge` through `assess` → ctx → `assessForgeCli`/`assessApi`, where a plain merge returns null when `ctx.allowMerge`.
  - guard-push: compute `reason = assessCommand(command, opts)`. If `reason` and the merge gate is open (`isGateOpen(session, { kind: "merge", promptId, readOnly: typeof agent_id === "string" })`) and `assessCommand(command, { ...opts, allowMerge: true })` is null, then run the ship check as today (ship gate, `assessShipAction`); if it denies, return the deny; otherwise return `preToolUseDecision("allow", "flow: the user wrote merge")`. Every other path is unchanged. Update the header comment.
- [ ] **Step 4: Run** the same command, then `node --test`. Expected: PASS, exit 0.
- [ ] **Step 5: Commit** `feat(flow): let the user's merge through the push guard`.

### Task 4: Review state covers HEAD

**Files:**
- Modify: `plugins/flow/scripts/lib/review-state.mjs`, `plugins/flow/scripts/review-state.mjs` (usage comment)
- Test: `plugins/flow/tests/review-state.test.mjs`

**Interfaces:**
- Produces: `recordReview(cwd, "done")` also stores `branch.<name>.flowReviewHead` = `git rev-parse HEAD`. `reviewState(...)` results gain `review: "done" | "pending" | null` and `coversHead: boolean` (true only when review is `done` and `flowReviewHead` equals HEAD). Existing fields unchanged.

- [ ] **Step 1: Write the failing tests** using `shippedRepo()`:
  - `test("done covers the commit it was recorded on")`: push, `recordReview(dir, "done")`; `state(repo).coversHead` true, `.review` `"done"`.
  - `test("a commit after done is not covered")`: then write and commit a file; `coversHead` false, `review` still `"done"`, `mode` still `"incremental"`.
  - `test("pending and no record do not cover HEAD")`: `review` `"pending"` / `null`, `coversHead` false.
- [ ] **Step 2: Run** `node --test plugins/flow/tests/review-state.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** in `recordReview` and `reviewState` (also on the `full(...)` early returns: `review` as read, `coversHead` false unless done and matching).
- [ ] **Step 4: Run** the same command and `node --test`. Expected: PASS, exit 0.
- [ ] **Step 5: Commit** `feat(flow): bind the review record to the reviewed commit`.

### Task 5: Rules, skill and docs

**Files:**
- Modify: `template/CLAUDE.md`, `plugins/flow/skills/ship/SKILL.md`, `README.md`, `CLAUDE.md` (repo rules: guard-push also answers `allow` while the merge gate is open)
- Test: `plugins/flow/tests/skills.test.mjs`

**Interfaces:**
- Consumes: `merge.md` (Task 2), `review-state.mjs` fields (Task 4).

- [ ] **Step 1: Update the skill tests first** in `skills.test.mjs`:
  - The test asserting `"Never merge"` instead asserts `"Never merge on your own"` and `"merge.md"` or the word `` `merge` `` in the closing instruction.
  - The test with `"list it under **Follow-ups**"` instead asserts `"**Also fixed**"` and asserts the text does not contain `"**Follow-ups**"`, and contains `"someone else's project"` (the fork exception).
  - New `test("ship records the review after the last commit")`: the text has `review-state.mjs done` after the `## 5. Commit` heading.
- [ ] **Step 2: Run** `node --test plugins/flow/tests/skills.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Edit the texts** as the spec's sections 1 and 2 say:
  - `template/CLAUDE.md`: branch rule (one branch per issue or request; consequences and finds on the same branch in the same pass; large finds raised first; a new unrelated request gets its own branch; contributions to other people's projects take only what the task needs); default-branch bullet ends "merged when the user writes `merge`".
  - `SKILL.md` step 4: fix every real finding (also pre-existing) except a large undertaking, which is named to the user; no follow-ups; fork exception; incremental mode loses "new work to a branch of its own" and reviews new work with the review agent, limited to the range since `since`. Move `review-state.mjs done` to after the commit in step 5. Description sections: replace **Follow-ups** with **Also fixed**. Closing paragraph: never merge on your own, never auto-merge, the merge runs only on the user's `merge`. Last line of step 6: tell the user to read the request and write `merge`.
  - `README.md`: flow section (one branch per issue, `/flow:ship`, read, `merge`), guard table row for the merge gate, hooks list gains `UserPromptSubmit`.
  - `CLAUDE.md`: the guard-push rule names the `allow` for merges through the merge gate.
- [ ] **Step 4: Run** `node --test`, `claude plugin validate .`, `claude plugin validate plugins/flow`. Expected: all exit 0.
- [ ] **Step 5: Commit** `docs: one branch per issue and merge on the word merge`.

### Task 6: Finish

- [ ] **Step 1:** Delete `docs/superpowers/specs/2026-12-10-ship-and-merge-flow-design.md` and this plan (the repo rule: the PR that finishes the work deletes them). Commit `chore: delete the finished ship-and-merge spec and plan`.
- [ ] **Step 2:** Run `node --test` and both `claude plugin validate` commands one last time; record exit codes as evidence.
