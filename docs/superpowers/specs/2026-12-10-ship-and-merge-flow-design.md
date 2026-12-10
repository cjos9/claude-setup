# Ship and merge flow: fewer branches, merge on one word

## Intent

The user works alone on most repositories: they are the only reviewer of every pull request. The
flow must keep them informed and keep code quality up without making them run the same ceremony
many times per session. Today a single work session ended in five branches, each needing a
checkout, a `/flow:ship`, a full review, a read and a manual merge.

What the user wants, in their words: not too much splitting. One issue is one branch. Whatever
results from working on it goes onto that branch, never onto a follow-up branch. Findings along
the way are fixed in the same go. Before the merge the flow stays as it is: `/flow:ship`, a review
agent goes over the code, real findings get fixed, the user looks over the result, then the merge,
which the user triggers by writing `merge`.

## Goals

- One branch per issue or per request from the user. Everything that follows from the work, and
  everything Claude finds along the way, lands on that branch in the same pass.
- The user triggers the merge by sending the single message `merge`. Claude checks that the
  request is green and reviewed, merges without a second confirmation prompt, deletes the branch,
  switches to the default branch and pulls.
- The pull request still shows the user what happened: the task's changes and the extra fixes,
  separately.

## Non-goals

- Automatic merging without the user's word. The user reads every request before it merges.
- Batch shipping of several branches in one `/flow:ship`: with one branch per issue it is not
  needed.
- Supporting Claude Code's built-in `/ship` or `/steward`. The user uses `/flow:ship` only; the
  push gate stays as it is.

## Anti-goals

- A follow-up branch, follow-up list or follow-up issue for something that came up while working
  on the branch.
- A merge that happens because a message merely contains the word "merge" ("don't merge yet").
- A merge of a request whose checks are red or pending, or whose review does not cover its HEAD.

## Constraints

- Hooks and scripts are dependency-free Node ESM, fail open (exit 0, no stdout on errors), run on
  Windows, macOS and Linux; every guard change gets a test in `plugins/flow/tests`.
- The repository is handed to colleagues: defaults must be safe for repositories where a merge
  deploys. The merge path only ever runs on the user's explicit `merge`, so it is safe as a default
  for everyone.
- guard-push keeps answering `ask` for `gh pr merge` / `glab mr merge` at any other time.
- GitHub (`gh`) and GitLab (`glab`) both; without a CLI the merge is left to the user.
- The repository's own commit rules win (this repository: keep commits, don't squash).

## Approaches considered for the merge trigger

- **A) The whole message is `merge`** (picked by the user). A `UserPromptSubmit` hook sees the
  prompt, opens a merge gate for exactly this turn and tells Claude what to do. Closest to how the
  user wants to work; exact match keeps it unambiguous.
- B) A `/flow:merge` skill, built like `/flow:ship`. Unambiguous, but one more command to know.
- C) A second `/flow:ship` on a finished request merges it. No new command, but `/flow:ship` would
  do two different things depending on state, and an accidental second call merges.

## Design

### 1. Branch rule (template/CLAUDE.md)

Replace "One branch per task" with: one branch per issue or per request from the user. What
follows from the work (tests, docs, code the change pulls along) and what Claude finds along the
way goes onto the same branch in the same pass. No follow-up branches. Only a find that is a
large undertaking of its own (a new feature, a redesign) is raised with the user first instead of
being done silently.

The Git bullet that says changes reach the default branch "through pull or merge requests the user
merges" becomes: through pull or merge requests, merged when the user writes `merge`.

The "Work only in the repository the task is about … note them as follow-ups" rule stays: other
repositories are out of scope, not findings to fix.

A new request from the user that has nothing to do with the open branch gets its own branch, also
while the first branch's request is open. Work that follows from the open branch's task stays on
it, also after it was shipped. (Builder's call, from the user's rule "one issue, one branch".)

In a contribution to someone else's project (a fork, or a project the user does not maintain; the
same test `/flow:ship` already uses for skipping the setup) only what the task needs goes onto the
branch; other finds are named to the user instead. (Builder's call: the user's rule is about their
own projects.)

### 2. `/flow:ship` review handling (plugins/flow/skills/ship/SKILL.md)

- Findings: every real problem the review finds is fixed on this branch, whether the branch caused
  it or it was there before. Only a find that is a large undertaking of its own is not fixed; it is
  named to the user. Dismissed findings keep their one-line reason.
- The request description loses **Follow-ups**; it gains **Also fixed** (fixes beyond the task:
  findings and things found along the way), so the user can tell them from the task while reading.
- The closing "Never merge" paragraph changes: never merge on your own and never request an
  auto-merge; the merge happens only on the user's `merge` (section 3).
- After the request is open or updated, end with one line telling the user to read it and write
  `merge` when it is fine.
- The incremental mode's "a shipped branch takes only such fixes; new work goes to a branch of its
  own" goes. Work added after the full review that is more than a fix of a finding, a CI failure or
  a review comment is reviewed by the review agent on the next `/flow:ship`, limited to what is new
  since the last review (the same range the incremental mode computes today). (Builder's call: the
  user wants a review agent over every code they read before merging.)
- `review-state.mjs` records the commit the review covered. `done` counts only while that commit
  is the branch's HEAD; any later commit makes the next `/flow:ship` review the new range first.

### 3. Merge on `merge`

**Trigger.** A new `UserPromptSubmit` hook (`plugins/flow/scripts/merge-on-word.mjs`, registered in
`hooks.json`) reads the prompt. Only when the trimmed prompt, case-insensitive, is exactly `merge`
does it act; anything else passes untouched and silently.

**Gate.** It opens a merge gate for the session, bound to the prompt id of this turn, in the same
style as the ship gate (`lib/ship-gate.mjs`: one file per session, temp-file-and-rename writes,
expiry, bound to one turn, closed by the Stop hook when no prompt id is available). Reusing
ship-gate's code with a second gate kind is preferred over a copy.

**Instructions to Claude.** The hook returns `additionalContext` that tells Claude to merge the
current branch's request now, following these steps (they live in the hook's text or in a
reference file the hook names, the builder picks):

1. Find the request for the current branch (`gh pr view --json number,state,mergeable,headRefName`,
   `glab mr view`). None, or the branch is the default branch: tell the user and stop.
2. Checks: all green (`gh pr checks`, `glab ci status`). Pending or red: tell the user which and
   stop. A repository without any CI (no checks reported, no pipeline) counts as passed: `check`
   and `test` already ran locally in the stop hook and in `/flow:ship` (the user's decision).
   Skipped and neutral checks count as passed; a failing optional check counts as red.
3. Review: `review-state.mjs` reports the branch's review as done for the current HEAD (not
   pending, no commits since). Otherwise tell the user to run `/flow:ship` first and stop.
4. Uncommitted or unpushed work on the branch: tell the user and stop; it is not part of what they
   read.
5. Merge with the forge's merge commit, keeping commits, and delete the remote branch
   (`gh pr merge <n> --merge`, then the remote branch; `glab mr merge <n> --remove-source-branch
   --yes`), unless the project's CLAUDE.md names another strategy. If the forge refuses (the
   strategy is not allowed, branch protection wants an approval): report the forge's message and
   stop. Never `--admin`, never another strategy on Claude's own.
6. In the main checkout: `git switch <default>`, `git pull --ff-only`, delete the local branch. In a
   worktree (`claude --worktree`), where the default branch is checked out elsewhere: leave the
   local branch and worktree alone and tell the user the worktree can be closed. (Builder's call.)
7. Report the merge in one line.

**Guard.** While the session's merge gate is open for the current turn, guard-push answers
`allow` for `gh pr merge` / `glab mr merge` (and the REST equivalents it already recognises), so
neither a permission prompt nor auto mode's classifier asks a second time: the user's `merge` is
the confirmation. Auto-merge (`--auto`, auto-merge push options) and `--admin` stay `ask` even then:
the user asked to merge now, normally. Releases, tag pushes, pushes to the default branch and force pushes keep
asking regardless of the gate.

**Without a CLI.** Claude tells the user to merge in the forge's web interface.

### 4. Docs and tests

- README: the flow section describes one branch per issue, `/flow:ship`, read, `merge`; the guard
  table gains the merge-gate row.
- Tests (in `plugins/flow/tests`): `review-state` `done` stops counting after a new commit; the hook opens the gate only for an exact `merge` (`merge`,
  ` Merge `, `MERGE` yes; `merge it`, `don't merge`, `merge?` no); the gate is bound to the turn and
  closes like the ship gate; guard-push allows `gh pr merge` while the merge gate is open and asks
  when it is closed or in another session; auto-merge and `--admin` still ask with the gate open; skills tests
  pin the ship skill's **Also fixed** section and the absence of **Follow-ups**.

### 5. Existing work on this branch

`chore/setup-friction` already carries four fixes from the same audit: docs-only changes skip the
stop check, `--force-with-lease` to a feature branch passes, `/flow:ship` runs `check` only once
(`run-flow.mjs verify`), no duplicate desktop notification in iTerm2/Ghostty/kitty. This design is
implemented on the same branch. `fix/stop-hook-toolchain` (issue #21) stays its own branch.

## Left to the builder

- Whether the merge steps live in the hook's `additionalContext` or in a reference file it points
  to.
- The exact shape of the shared gate code (one module with two gate kinds, or a small generic
  gate module both use).
- Exact wording of the template rule, the skill text and the README, within the rules above.
