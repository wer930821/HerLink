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

const { containsSocialExchangeIntent, containsSplitSocialExchangeIntent, isWithinSocialExchangeGuardWindow, resolveSocialExchangeGuardStart, isSocialExchangeGuardIdentity } =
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


test("擋拆字/分隔符號分開打（單則）", () => {
  for (const text of [
    "加 我 賴",
    "加.我.賴",
    "加、我、賴",
    "換 i g 聊",
    "我 的 i g 是 a b c 1 2 3",
    "i g : a b c 1 2 3",
    "微 信 號 abc123",
    "line . me / abc",
    "09 1234 5678",
  ]) {
    assert.equal(containsSocialExchangeIntent(text), true, text);
  }
});

test("跨訊息分開打：串接後擋（後端觸發器同規則）", () => {
  // 後端把同一人最近幾則訊息串接後丟同一套規則，這裡以串接字串驗證
  for (const parts of [
    ["加", "我", "賴"],
    ["加我", "賴"],
    ["我的", "ig", "是abc123"],
    ["ig:", "abc123"],
    ["09", "1234", "5678"],
    ["line", ".me/abc"],
    ["換", "line", "聊吧"],
    ["abc@", "gmail.com"],
    ["給我", "妳的ig"],
  ]) {
    assert.equal(containsSplitSocialExchangeIntent(parts.join("")), true, parts.join("|"));
  }
});

test("分開打規則不誤擋正常句子串接", () => {
  for (const parts of [
    ["我在IG看作品", "加油"],
    ["加油", "我在IG看作品"],
    ["交換禮物", "ig限動很好看"],
    ["加油", "今天聊得很開心"],
    ["line貼圖好可愛", "我也喜歡"],
    ["她ig限動很好看", "交換禮物準備好了"],
    ["加", "油"],
    ["我", "喜歡", "ig", "的", "濾鏡"],
  ]) {
    assert.equal(containsSplitSocialExchangeIntent(parts.join("")), false, parts.join("|"));
  }
});


test("擋簡字交換聯絡方式", () => {
  for (const text of [
    "换微信", "换个地方聊", "加我微信", "加个微信", "你的微信号", "微信号是abc123",
    "账号是abc123", "帐号abc123", "给我你的联系方式", "换个联系方式", "私信我",
    "给我你的微信", "扫码加我", "发我二维码", "二维码加我", "加好友去微信",
    "微信加好友", "换qq", "加qq", "qq号123456", "给我你的手机号", "电话号码是13812345678",
    "加我好友吧去微信聊", "加赖", "换赖聊", "去微信联系", "13812345678",
  ]) {
    assert.equal(containsSocialExchangeIntent(text), true, text);
  }
});

test("簡字不誤擋正常聊天", () => {
  for (const text of [
    "我在微信看文章", "换衣服", "联系不上她", "二维码扫不出来",
    "微信支付很方便", "我没有联系方式", "电话没电了", "加好友功能在哪",
  ]) {
    assert.equal(containsSocialExchangeIntent(text), false, text);
  }
});

test("簡字跨訊息分開打串接擋、不誤擋", () => {
  for (const parts of [["换","微信"],["加","个","微信"],["给我","你的微信"],["扫码","加我"],["换个","地方聊"],["qq","号123456"]]) {
    assert.equal(containsSplitSocialExchangeIntent(parts.join("")), true, parts.join("|"));
  }
  for (const parts of [["换衣服","我在微信看文章"],["联系不上","她"],["二维码","扫不出来"]]) {
    assert.equal(containsSplitSocialExchangeIntent(parts.join("")), false, parts.join("|"));
  }
});


test("擋英文交換聯絡方式（含拆字）", () => {
  for (const text of [
    "add me on ig", "add me on insta", "add me on instagram", "add me on line",
    "dm me on telegram", "text me on whatsapp", "let's move to whatsapp",
    "move to snapchat", "give me your number", "give me your instagram",
    "what's your ig", "what is your snapchat", "my ig is abc123", "dm me",
    "a d d m e o n i g", "my i g is abc123", "add me on whats app",
    "add me on tele gram", "add me on insta gram",
  ]) {
    assert.equal(containsSocialExchangeIntent(text), true, text);
  }
  for (const parts of [["add","me","on","ig"],["my","ig","is","abc123"],["add me on","whats","app"]]) {
    assert.equal(containsSplitSocialExchangeIntent(parts.join("")), true, parts.join("|"));
  }
});

test("英文不誤擋正常聊天", () => {
  for (const text of [
    "I saw it on instagram", "add oil", "text me later", "what's your name",
    "I like whatsapp stickers", "move to Taipei next year",
  ]) {
    assert.equal(containsSocialExchangeIntent(text), false, text);
  }
});


test("LINE 各種寫法都擋、不誤擋", () => {
  for (const text of [
    "add me on LINE", "add me on Line", "add me on l i n e", "line id abc123",
    "line id", "my line is abc123", "add my line", "加line", "加LINE", "加我賴",
    "加我lai", "加我ㄌㄞˋ", "換ㄌㄞ聊",
  ]) {
    assert.equal(containsSocialExchangeIntent(text), true, text);
  }
  for (const text of ["deadline 是明天", "online 上課", "line up 排隊", "我在line看貼圖"]) {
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

test("重新配到窗從 matched_at 算", () => {
  const now = new Date("2026-12-28T23:00:00+08:00");
  // 舊聊天室建立於 10 月、今天重新配到：窗內要擋
  const start = resolveSocialExchangeGuardStart(
    "2026-12-28T22:30:00+08:00",
    "2026-10-25T18:30:00+08:00"
  );
  assert.equal(isWithinSocialExchangeGuardWindow(start, now), true);
  // 沒重配（matched_at 退回 created_at）：早就超過一天放行
  assert.equal(
    isWithinSocialExchangeGuardWindow(
      resolveSocialExchangeGuardStart(null, "2026-10-25T18:30:00+08:00"),
      now
    ),
    false
  );
  assert.equal(resolveSocialExchangeGuardStart(null, null), null);
});

test("全開：所有身分都適用（無白名單）", () => {
  assert.equal(isSocialExchangeGuardIdentity("孤星企鵝"), true);
  assert.equal(isSocialExchangeGuardIdentity("隨便一個路人"), true);
  assert.equal(isSocialExchangeGuardIdentity(""), true);
  assert.equal(isSocialExchangeGuardIdentity(null), true);
  assert.equal(isSocialExchangeGuardIdentity(undefined), true);
});
