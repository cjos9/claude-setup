import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { compareReleases, isStale, latestRelease, noticeText, parseRelease, readJsonFile, writeJsonFile } from "../scripts/lib/update.mjs";
import { removeDir } from "./helpers.mjs";

test("only plain vMAJOR.MINOR.PATCH tags are releases", () => {
  assert.deepEqual(parseRelease("v1.10.0"), [1, 10, 0]);
  for (const tag of ["v2.0.0-rc1", "release-3", "1.2.3", "v1.2", "v1.2.0-3-gabc1234", "v1.2.0-dirty", ""]) assert.equal(parseRelease(tag), null, tag);
});

test("releases compare numerically", () => {
  assert.ok(compareReleases("v1.10.0", "v1.9.0") > 0);
  assert.ok(compareReleases("v1.9.9", "v2.0.0") < 0);
  assert.equal(compareReleases("v1.2.0", "v1.2.0"), 0);
});

test("the highest release wins among ls-remote lines, others are ignored", () => {
  const out = "a\trefs/tags/v1.9.0\nb\trefs/tags/v1.10.0\r\nc\trefs/tags/v2.0.0-rc1\nd\trefs/tags/nightly\n";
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
  assert.equal(noticeText("v1.2.0", "v2.0.0"), "claude-setup v2.0.0 is available (installed v1.2.0): /flow:update. Major release: read what you have to do in its release notes.");
  assert.equal(noticeText("v1.3.0", "v1.3.0"), null);
  assert.equal(noticeText("v1.3.0", "v1.2.9"), null);
  assert.equal(noticeText("v1.3.0", null), null);
});

test("a corrupt or missing state file reads as null, a written one reads back", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-update-"));
  t.after(() => removeDir(dir));
  const file = path.join(dir, "update-check.json");
  assert.equal(readJsonFile(file), null);
  fs.writeFileSync(file, "{not json");
  assert.equal(readJsonFile(file), null);
  writeJsonFile(file, { checkedAt: 1, latest: "v1.0.0" });
  assert.deepEqual(readJsonFile(file), { checkedAt: 1, latest: "v1.0.0" });
});
