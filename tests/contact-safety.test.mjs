import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const buildDir = join(repoRoot, "work", "test-build-contact-safety");
rmSync(buildDir, { recursive: true, force: true });
execFileSync(process.execPath, [
  join(repoRoot, "node_modules", "typescript", "bin", "tsc"),
  "--ignoreConfig",
  join(repoRoot, "lib", "contact-safety.ts"),
  "--target",
  "ES2022",
  "--module",
  "nodenext",
  "--moduleResolution",
  "nodenext",
  "--skipLibCheck",
  "--outDir",
  buildDir,
], { stdio: "inherit" });

const { containsSocialExchangeIntent, isWithinSocialExchangeGuardWindow } =
  await import(pathToFileURL(join(buildDir, "contact-safety.js")).href);

test.after(() => {
  rmSync(buildDir, { recursive: true, force: true });
});

test("擋交換聯絡方式意圖", () => {
  for (const text of [
    "加我賴",
    "加賴 id abc123",
    "我的ig是 @abc.def",
    "ig: abc123",
    "換line聊吧",
    "用telegram聯絡",
    "微信號 abc123",
    "加微信",
    "t.me/abc",
    "instagram.com/abc",
    "09-1234-5678",
    "私訊我ig",
    "賴id:abc",
    "whatsapp +886912345678",
    "給我妳的ig",
  ]) {
    assert.equal(containsSocialExchangeIntent(text), true, text);
  }
});

test("不誤擋正常聊天", () => {
  for (const text of [
    "我在IG看到一個作品",
    "line貼圖好可愛",
    "她ig限動很好看",
    "@小明 你看",
    "今天聊得很開心",
    "我喜歡用line pay",
    "ig story 好好看",
    "telegram 新聞頻道",
  ]) {
    assert.equal(containsSocialExchangeIntent(text), false, text);
  }
});

test("24 小時窗", () => {
  const now = new Date("2026-12-28T22:00:00+08:00");
  assert.equal(
    isWithinSocialExchangeGuardWindow("2026-12-28T21:00:00+08:00", now),
    true
  );
  assert.equal(
    isWithinSocialExchangeGuardWindow("2026-12-27T21:59:00+08:00", now),
    false
  );
  assert.equal(isWithinSocialExchangeGuardWindow(null, now), false);
});
