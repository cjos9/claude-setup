# Update notice and /flow:update

## Intent

When the maintainer tags a new release, colleagues who use the setup should learn about it without remembering to check, and install it with one confirmation instead of typing git and installer commands. Nothing is installed without that confirmation.

## Goals

- At session start, a one-line notice when a newer release tag than the checked-out one exists, for example `claude-setup v1.3.0 is available (installed v1.2.0): /flow:update`. A major release says so in the notice.
- `/flow:update` shows what changes, asks yes or no, and on yes updates the checkout to the newest release tag and runs the installer. It ends by asking for a restart of Claude Code.
- Session start never waits for the network.

## Non-goals

- No automatic install without a confirmation.
- No notice and no update for a checkout on any other branch than the remote's default branch, with uncommitted changes, or with commits the remote does not have. That is a maintainer's or a hacker's checkout.
- Profile and team repositories are not pulled.
- No restart of Claude Code (impossible from inside the session).

## Anti-goals

- A session start that hangs, or asks for credentials, because the forge is slow, offline or needs a sign-in.
- An update that overwrites local changes or leaves the checkout half switched.

## Approaches

1. **Check synchronously at session start**, once a day, with a time limit. The notice comes in the same session, but the first session of the day waits for the network.
2. **Check in the background, show at the next start** (picked). The hook reads a cached result instantly; when it is older than a day, it starts a detached process that queries the remote and writes the cache. A new tag shows up at most a day and a session late, which does not matter for releases.
3. Status line indicator: dropped, the status line belongs to the template and profiles may replace it.

Dialog: the notice points to `/flow:update`, which the user starts (picked). Claude asking on its own at the first message of a session was dropped: it interrupts the task the user came for.

## Two kinds of checkout

A fresh clone stands on `main`, so most colleagues follow `main`; others check out a release tag.

- **Release checkout**: a detached HEAD exactly on a release tag. The update checks out the newest tag.
- **Main checkout**: the remote's default branch, tracking it, without local commits or changes. Its installed release is the highest release tag contained in HEAD. The notice comes when the remote has a higher release tag; the update is `git pull --ff-only` (a fast-forward of the branch to its upstream), so the checkout keeps following `main`. A maintainer who tags their own `main` has the tag in HEAD and gets no notice.

## Design

- **SessionStart hook** `plugins/flow/scripts/update-notice.mjs` (fails open like every hook: exit 0, no output on error).
  - Off with `FLOW_UPDATE_CHECK=off`, like `FLOW_NOTIFY`.
  - Finds the checkout: `repo` in `~/.claude/claude-setup/installed.json`, which the installer starts writing. Without it, no notice until the next install.
  - Reads the installed release locally (no network): for a release checkout the tag itself, for a main checkout the highest release tag merged into HEAD. Only a plain `vMAJOR.MINOR.PATCH` counts.
  - Reads the cache `~/.claude/claude-setup/update-check.json` (`checkedAt`, `remote`, `latest`). If it is missing or older than 24 hours, spawns itself detached with `--refresh` and returns at once.
  - If `latest` is a higher `vMAJOR.MINOR.PATCH` than the checked-out one, prints the notice as `systemMessage`.
- **Refresh** (`--refresh`): `git ls-remote --tags --refs <remote>` with `GIT_TERMINAL_PROMPT=0` and a time limit, picks the highest `vMAJOR.MINOR.PATCH`, writes the cache. On failure it writes `checkedAt` anyway, so an offline machine retries the next day, not at every start. The remote is the one `lib/forge.mjs` picks.
- **Script** `plugins/flow/scripts/update.mjs`:
  - `status`: JSON with `mode` (`release` or `main`), `current`, `latest`, `canUpdate` and a `reason` when it cannot (other branch or commits past a tag, uncommitted changes, local commits, no newer tag, no `repo`). Fetches first, so it does not depend on the cache.
  - `apply <tag>`: checks the same conditions again; a release checkout runs `git checkout <tag>`, a main checkout `git merge --ff-only <upstream>` and then needs `<tag>` in HEAD; then runs `scripts/install.mjs` from the checkout (the installer remembers profile and team), then removes the cache. A failed step stops and reports it; the checkout stays on the old tag if the switch did not happen.
- **Skill** `plugins/flow/skills/update/SKILL.md`, `disable-model-invocation: true`: runs `status`; shows the changes (release notes through `gh`/`glab` when signed in, else `git log --oneline <current>..<latest>`), highlights a major release; asks yes or no; on yes runs `apply` and shows the installer's output; ends with "restart Claude Code". After a major release it reminds the user to read what they have to do.
- **Installer**: writes `repo` into `installed.json`.
- **Docs**: README (the notice, `/flow:update`, `FLOW_UPDATE_CHECK`), the Versions section.
- **Tests**: version comparison and parsing, cache age logic, notice text (major and minor), no notice off a tag / dirty / without `repo` / with `FLOW_UPDATE_CHECK=off`, `status` and `apply` against a temporary bare remote with tags, hook output on broken input (fails open). The platform is injected, not read.

## Left to the builder

- Check during implementation that Claude Code shows a SessionStart `systemMessage` to the user. If it does not, use `additionalContext` telling Claude to mention the update once in its first reply.
- How the detached refresh is spawned on Windows (`detached`, `windowsHide`, `unref`, stdio ignored), so no console window flashes.
