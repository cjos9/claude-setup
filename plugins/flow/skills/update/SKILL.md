---
name: update
description: Install the newest claude-setup release - show what changes, ask, then move the claude-setup checkout to the release and run the installer.
disable-model-invocation: true
---

# Update claude-setup

This updates the claude-setup checkout on this machine, not the project you are working in.

1. Run `node "${CLAUDE_SKILL_DIR}/../../scripts/update.mjs" status`. Its JSON names the checkout (`repo`), its `mode` (`release`: it stands on a release tag; `main`: it follows the default branch), the installed release (`current`), the newest release (`latest`), `canUpdate` and, when it cannot update, the `reason` and a `detail`. If `canUpdate` is false, explain the reason in one line and stop:
   - `up-to-date`: `current` is the newest release.
   - `local-changes`: the checkout has uncommitted changes; commit or discard them first.
   - `local-commits`: the checkout has commits its remote does not have; push or drop them first.
   - `not-on-release`: the checkout is on another branch or on commits past a release tag; update it with git.
   - `fetch-failed`: the remote could not be reached (offline, or the forge needs a sign-in); show `detail` and suggest trying again later.
   - `no-repo`: the installer has not recorded the checkout yet; run the installer once (`install.ps1` or `./install.sh`).
2. Show what changes from `current` to `latest`, always inside `repo`, in the same command: run `cd "<repo>" && node "${CLAUDE_SKILL_DIR}/../../scripts/forge.mjs"`. With a signed-in `cli`, show the release notes of every release after `current` up to `latest` (`cd "<repo>" && gh release view <tag> --json body --jq .body`, `cd "<repo>" && glab release view <tag>`); otherwise, or when there are none, show `git -C "<repo>" log --oneline <current>..<latest>`. When the major version rises, say first that this release asks the user to act, and show what it asks.
3. Ask the user whether to install `latest` now, with yes and no as the answers (AskUserQuestion when available). Say what will happen: for `release`, the checkout switches to the tag; for `main`, it is fast-forwarded and keeps following the default branch. On no, stop.
4. Run `node "${CLAUDE_SKILL_DIR}/../../scripts/update.mjs" apply <latest>` with a time limit of 10 minutes and show the installer's output. If it stops, show the step and the message and stop. When the step is `install`, the new release is already checked out: tell the user to run the installer again (`install.ps1` or `./install.sh` in `repo`).
5. Tell the user to restart Claude Code so the new plugin and settings take effect. Profile and team repositories are not updated: `git pull` in them if they are used.
