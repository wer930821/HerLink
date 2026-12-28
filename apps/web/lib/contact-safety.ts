// NOTE: This file is a copy of the repo-root lib/ equivalent, kept inside apps/web
// so the Cloudflare Workers build (which confines module resolution to apps/web)
// can resolve it. Keep both copies in sync.
function normalizeText(value: string | null | undefined) {
  return (value ?? "").trim().replace(/\s+/g, " ");
}

export function containsSensitiveContactInfo(value: string | null | undefined) {
  const normalized = normalizeText(value).toLowerCase();
  if (!normalized) {
    return false;
  }

  return (
    /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(normalized) ||
    /(?:\+886[-\s]?9\d{2}[-\s]?\d{3}[-\s]?\d{3}|09\d{2}[-\s]?\d{3}[-\s]?\d{3})/.test(normalized) ||
    /\bline\s*(?:id|帳號)?\s*[:：]?\s*@?[a-z0-9._-]{3,}\b/i.test(normalized) ||
    /\b(?:ig|instagram)\s*(?:id|帳號|account)?\s*[:：]?\s*@?[a-z0-9._]{3,}\b/i.test(normalized) ||
    /\b(?:telegram|tg)\s*(?:id|帳號)?\s*[:：]?\s*@?[a-z0-9_]{3,}\b/i.test(normalized) ||
    /\bdiscord\s*(?:id|帳號)?\s*[:：]?\s*[a-z0-9_.]{2,}(?:#\d{4})?\b/i.test(normalized) ||
    /\bwechat\s*(?:id|帳號)?\s*[:：]?\s*[a-z0-9_-]{3,}\b/i.test(normalized)
  );
}

// 聊滿一天前擋換社交 App（2026-12-28 站長交辦，防詐騙太快把人帶走）。
// 只擋「交換聯絡方式」的意圖，單純聊到 IG 作品、LINE 貼圖、一般 @ 提及不擋。
// 後端 migration 20261228230000 有同一套規則的觸發器，前後端一起擋。
export const SOCIAL_EXCHANGE_GUARD_MESSAGE =
  "聊滿一天再換聯絡方式，保護妳的安全🥹 先在這裡聊聊吧";

export const SOCIAL_EXCHANGE_GUARD_HOURS = 24;

// 先只對站長自己的身分啟用測試（2026-12-28 交辦），測好說全開再拿掉白名單。
// 後端 migration 觸發器有同一份名單，兩邊要一起改。
export const SOCIAL_EXCHANGE_GUARD_IDENTITIES = ["孤星企鵝", "摸雪流星", "摘茶葡萄"];

export function isSocialExchangeGuardIdentity(
  anonymousDisplayName: string | null | undefined
) {
  return (
    !!anonymousDisplayName &&
    SOCIAL_EXCHANGE_GUARD_IDENTITIES.includes(anonymousDisplayName.trim())
  );
}

// 平台字含簡體「赖」與 QQ（2026-12-28 站長交辦簡字也要封）
const PLATFORM =
  "(?:line|賴|赖|ig|instagram|telegram|tg|whatsapp|微信|wechat|discord|qq|snapchat|insta|ㄌㄞˋ|ㄌㄞ)";

// 交換意圖動詞（繁簡並列：換/换、給/给、傳/传、私訊/私信、交換/交换）
const EXCHANGE_VERB =
  "(?:加|換|换|改用|互加|交換|交换|私訊|私信|私我|密我|傳給我|传给我|給我|给我|給妳|給你|给你)";

// 帳號類名詞（繁簡並列：帳號/帐号/账号、號/号）
const ACCOUNT_WORD = "(?:是|id|帳號|帐号|账号|號|号|account|is)";

// 分開打/拆字防堵（2026-12-28）：「加 我 賴」「加.我.賴」先去掉空白與
// 分隔符號再用「緊鄰」嚴格規則判（動詞直接接平台字），避免把
// 「我在IG看作品」+「加油」這類正常句子誤擋。後端觸發器另串接
// 同一聊天室最近幾則訊息用同一套嚴格規則判跨訊息分開打。
function compactForSplitCheck(value: string) {
  return value.replace(/[\s.·・,，。、\-_~*|/\\]+/g, "");
}

export function containsSplitSocialExchangeIntent(value: string | null | undefined) {
  const normalized = normalizeText(value).toLowerCase();
  const compact = compactForSplitCheck(normalized);
  if (!compact) {
    return false;
  }
  return (
    /(?:lineme|linee|instagramcom|telegramme|wame|weixinqqcom)/.test(compact) ||
    /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/.test(normalized) ||
    /[a-z0-9._%+-]+@[a-z0-9]+(?:com|tw|net|org|io)(?:[^a-z0-9]|$)/.test(compact) ||
    /(?:^|[^0-9])(?:\+8869\d{8}|09\d{8}|1[3-9]\d{9})(?:[^0-9]|$)/.test(compact) ||
    new RegExp(
      `${EXCHANGE_VERB}(?:個|个)?(?:我|妳|你)?(?:的)?${PLATFORM}`
    ).test(compact) ||
    new RegExp(`${PLATFORM}(?:聊|聯絡|联系|傳訊息|传讯息|私訊|私信)`).test(compact) ||
    new RegExp(
      `${PLATFORM}${ACCOUNT_WORD}[:：]?@?[a-z0-9]{2,}`
    ).test(compact) ||
    new RegExp(`${PLATFORM}[:：]@?[a-z0-9]{3,}`).test(compact) ||
    new RegExp(`${PLATFORM}@[a-z0-9]{3,}`).test(compact) ||
    /@[a-z0-9]{3,}(?:ig|instagram|telegram|tg|line|賴|赖|qq)/.test(compact) ||
    // 簡字/其他交換說法（緊鄰嚴格版，串接也適用）
    /(?:私信我|私訊我|扫码加|掃碼加)/.test(compact) ||
    /(?:換|换)(?:個|个)?地方(?:聊|聯絡|联系)/.test(compact) ||
    /(?:給我|给我|給妳|給你|给你|你的|妳的|換|换|交換|交换)(?:個|个)?(?:聯絡方式|联系方式)/.test(compact) ||
    /(?:聯絡方式|联系方式)(?:給我|给我|是)/.test(compact) ||
    /(?:給我|给我|你的|妳的|我的是)(?:手機號|手机号|電話號碼|电话号码|電話|电话)/.test(compact) ||
    /(?:手機號|手机号|電話號碼|电话号码)(?:是)?[:：]?(?:1[3-9]\d{9}|09\d{8})/.test(compact) ||
    /(?:扫|掃|發|发|給|给)(?:我|你|妳)?(?:的)?(?:二維碼|二维码)/.test(compact) ||
    /(?:二維碼|二维码)(?:加我|加好友)/.test(compact) ||
    new RegExp(`(?:加好友|加我好友)(?:去|到)?${PLATFORM}`).test(compact) ||
    new RegExp(`${PLATFORM}加好友`).test(compact) ||
    /(?:你的|妳的)(?:微信号|微信號|账号|帐号|帳號|手机号|手機號)/.test(compact) ||
    /(?:账号|帐号|帳號)(?:是)?[:：]?[a-z0-9]{3,}/.test(compact) ||
    // 英文交換意圖（拆字/串接版：a d d m e o n i g 去空白後同形）
    new RegExp(`(?:addme|dmme|textme|messageme|findme|followme)(?:on)?${PLATFORM}`).test(compact) ||
    new RegExp(`(?:moveto|switchto|goto|letstakethisto)${PLATFORM}`).test(compact) ||
    /(?:givemeyour|whatsyour|whatisyour)(?:number|phone|ig|instagram|insta|line|telegram|whatsapp|snapchat|qq|wechat|discord)/.test(compact) ||
    /dmme(?:on)?(?:ig|instagram|insta|line|telegram|whatsapp|snapchat)/.test(compact) ||
    // LINE 變體：add my line / 加我lai（拼音）/ line id
    new RegExp(`add(?:my|meon)${PLATFORM}`).test(compact) ||
    /(?:加|換|换)(?:我|你|妳)?lai(?:[^a-z0-9]|$)/.test(compact) ||
    /(?:line|賴|赖)(?:id|帳號|帐号|账号)/.test(compact)
  );
}

export function containsSocialExchangeIntent(value: string | null | undefined) {
  const normalized = normalizeText(value).toLowerCase();
  if (!normalized) {
    return false;
  }
  if (containsSplitSocialExchangeIntent(normalized)) {
    return true;
  }

  return (
    // 直接貼帳號連結
    /(?:line\.me|lin\.ee|instagram\.com|t\.me|telegram\.me|wa\.me|api\.whatsapp\.com|weixin\.qq\.com)/.test(
      normalized
    ) ||
    // 電話 / email 本身就是換聯絡方式
    /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/.test(normalized) ||
    /(?:\+886[-\s]?9\d{2}[-\s]?\d{3}[-\s]?\d{3}|09\d{2}[-\s]?\d{3}[-\s]?\d{3}|09[-\s]\d{4}[-\s]\d{4})/.test(
      normalized
    ) ||
    // 加賴 / 換 IG / 私訊我 TG 這類交換意圖
    new RegExp(
      `${EXCHANGE_VERB}[^。！？!?\\n]{0,6}${PLATFORM}`
    ).test(normalized) ||
    // 用 LINE 聊 / 到 IG 聯絡
    new RegExp(`${PLATFORM}\\s*(?:聊|聯絡|联系|傳訊息|传讯息|私訊|私信)`).test(normalized) ||
    // 我的 IG 是 xxx / 賴 id / 微信號
    new RegExp(
      `(?:我的|我)\\s*${PLATFORM}\\s*${ACCOUNT_WORD}\\s*[:：]?\\s*@?[a-z0-9._-]{2,}`
    ).test(normalized) ||
    new RegExp(
      `${PLATFORM}\\s*${ACCOUNT_WORD}\\s*(?:是)?\\s*[:：]?\\s*@?[a-z0-9._-]{3,}`
    ).test(normalized) ||
    // IG: xxx / line：@xxx 這種冒號帶帳號
    new RegExp(`${PLATFORM}\\s*[:：]\\s*@?[a-z0-9._-]{3,}`).test(normalized) ||
    // 平台字旁邊直接給 @帳號（一般 @ 提及不算，要有平台字）
    new RegExp(`${PLATFORM}[^a-z0-9@]{0,8}@[a-z0-9._]{3,}`).test(normalized) ||
    /@[a-z0-9._]{3,}[^a-z0-9@]{0,8}(?:ig|instagram|telegram|tg|line|賴|赖|qq)/.test(
      normalized
    ) ||
    // WhatsApp 直接給號碼
    /whatsapp[^0-9]{0,8}\+?\d[\d\s-]{7,}\d/.test(normalized) ||
    // 簡字交換說法（寬鬆版）：换个地方聊 / 私信我 / 扫码加我
    /(?:私信我|私訊我|扫码加|掃碼加)/.test(normalized) ||
    /(?:換|换)(?:個|个)?地方(?:聊|聯絡|联系)/.test(normalized) ||
    /(?:給我|给我|給妳|給你|给你|你的|妳的|換|换|交換|交换)[^。！？!?\n]{0,4}(?:聯絡方式|联系方式)/.test(normalized) ||
    /(?:聯絡方式|联系方式)(?:給我|给我|是)/.test(normalized) ||
    /(?:給我|给我|你的|妳的|我的是)[^。！？!?\n]{0,4}(?:手機號|手机号|電話號碼|电话号码|電話|电话)/.test(normalized) ||
    /(?:手機號|手机号|電話號碼|电话号码)\s*(?:是)?\s*[:：]?\s*(?:1[3-9]\d{9}|09\d{8})/.test(normalized) ||
    /(?:扫|掃|發|发|給|给)[^。！？!?\n]{0,4}(?:二維碼|二维码)/.test(normalized) ||
    /(?:二維碼|二维码)[^。！？!?\n]{0,4}(?:加我|加好友)/.test(normalized) ||
    new RegExp(`(?:加好友|加我好友)[^。！？!?\\n]{0,6}${PLATFORM}`).test(normalized) ||
    new RegExp(`${PLATFORM}[^。！？!?\\n]{0,4}加好友`).test(normalized) ||
    /(?:你的|妳的)(?:微信号|微信號|账号|帐号|帳號|手机号|手機號)/.test(normalized) ||
    /(?:账号|帐号|帳號)\s*(?:是)?\s*[:：]?\s*[a-z0-9]{3,}/.test(normalized) ||
    // 英文交換意圖（寬鬆版）
    new RegExp(`(?:add|dm|text|message|find|follow)\\s+me\\s+(?:on\\s+)?${PLATFORM}`).test(normalized) ||
    new RegExp(`(?:move|switch|go)\\s*(?:to|on)\\s*${PLATFORM}`).test(normalized) ||
    /(?:give me your|what'?s your|what is your)\s*(?:number|phone|ig|instagram|insta|line|telegram|whatsapp|snapchat|qq|wechat|discord)/.test(normalized) ||
    /\bdm me\b/.test(normalized) ||
    new RegExp(`add\\s+(?:my|me\\s+on)\\s+${PLATFORM}`).test(normalized) ||
    /(?:加|換|换)\s*(?:我|你|妳)?\s*lai\b/.test(normalized) ||
    /(?:line|賴|赖)\s*(?:id|帳號|帐号|账号)/.test(normalized)
  );
}

// 這一輪配對開始時間：重新配到／恢復聊天時 matched_at 會重蓋，
// 24 小時窗從 matched_at 算；查不到（舊資料/migration 未跑）退回 created_at。
export function resolveSocialExchangeGuardStart(
  matchedAt: string | null | undefined,
  sessionCreatedAt: string | null | undefined
) {
  return matchedAt || sessionCreatedAt || null;
}

export function isWithinSocialExchangeGuardWindow(
  sessionCreatedAt: string | null | undefined,
  now: Date = new Date()
) {
  if (!sessionCreatedAt) {
    return false;
  }
  const created = new Date(sessionCreatedAt).getTime();
  if (!Number.isFinite(created)) {
    return false;
  }
  return now.getTime() - created < SOCIAL_EXCHANGE_GUARD_HOURS * 60 * 60 * 1000;
}
