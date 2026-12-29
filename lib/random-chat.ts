import { supabase } from "./supabase";
import { ensureAnonymousPrincipal } from "./recovery";
import { isAuthSessionError, repairAuthSession } from "./session-repair";
import {
  containsSocialExchangeIntent,
  isWithinSocialExchangeGuardWindow,
  resolveSocialExchangeGuardStart,
  SOCIAL_EXCHANGE_GUARD_MESSAGE,
} from "./contact-safety";

export type RandomSessionStatus = "active" | "ended";

export type RandomSession = {
  id: string;
  status: RandomSessionStatus;
  created_at: string;
  ended_at: string | null;
  ended_reason: string | null;
  ended_by_me: boolean | null;
  partner_anonymous_display_name: string;
  partner_anonymous_avatar: string | null;
  partner_verified: boolean;
  partner_age_display: string | null;
  partner_city: string | null;
  icebreaker_prompt: string | null;
  icebreaker_category: string | null;
  icebreaker_turn: number | null;
  // 聊天室列表未讀提醒用，migration 20261028010000 之後才有。
  // migration 還沒執行時這些欄位是 undefined，App 要當成沒有未讀、
  // 沒有最後一句來顯示，不能因為欄位不存在就壞掉。
  unread_count?: number | null;
  last_message_preview?: string | null;
  last_message_at?: string | null;
  last_message_type?: string | null;
  last_message_is_mine?: boolean | null;
  // 最近已結束聊天室用（migration 20261106150000 之後才有）。
  // 供「結束後也能封鎖」：列表顯示對方身分，封鎖走 session id。
  partner_user_id?: string | null;
};

export type RandomMessage = {
  id: string;
  session_id: string;
  content: string;
  created_at: string;
  recalled_at: string | null;
  is_mine: boolean;
  risk_level: string | null;
  risk_types: string[] | null;
  message_type: "text" | "image";
  media_path: string | null;
  media_mime: string | null;
  media_size: number | null;
  media_width: number | null;
  media_height: number | null;
  reply_to_message_id: string | null;
  reply_message_id: string | null;
  reply_is_mine: boolean | null;
  reply_message_type: "text" | "image" | null;
  reply_body: string | null;
  reply_media_path: string | null;
};

export type RandomMatchResult = {
  status: "waiting" | "matched";
  session_id: string | null;
  matched_user_id: string | null;
};

export type AnonymousContactStatus = {
  contact_id: string;
  status: "pending" | "active";
  my_approved: boolean;
  partner_approved: boolean;
};

export type AnonymousContact = AnonymousContactStatus & {
  source_session_id: string | null;
  partner_user_id: string;
  partner_anonymous_display_name: string;
  partner_anonymous_avatar: string;
  partner_verified: boolean;
  created_at: string;
  activated_at: string | null;
};

export type AnonymousContactSession = {
  status: "created" | "existing";
  session_id: string;
};


export type RandomReportCategory =
  | "spam"
  | "scam"
  | "money_request"
  | "investment_scam"
  | "harassment"
  | "sexual_content"
  | "threat"
  | "impersonation"
  | "suspected_minor"
  | "other";

export const RANDOM_REPORT_CATEGORY_OPTIONS: Array<{
  value: RandomReportCategory;
  label: string;
}> = [
  { value: "spam", label: "垃圾訊息 / 廣告" },
  { value: "scam", label: "詐騙" },
  { value: "money_request", label: "索取金錢" },
  { value: "investment_scam", label: "投資詐騙" },
  { value: "harassment", label: "騷擾" },
  { value: "sexual_content", label: "露骨內容" },
  { value: "threat", label: "威脅" },
  { value: "impersonation", label: "冒名" },
  { value: "suspected_minor", label: "疑似未成年" },
  { value: "other", label: "其他" },
];

const rpc = supabase as any;

function firstRow<T>(rows: T[] | null | undefined): T | null {
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

// 訊息列邊界驗證：正式 DB 的 send_random_message 有兩個 overload，
// 回傳列形狀偶爾缺欄位；缺 id/created_at 的列進清單會在 render 期
// throw 造成整頁黑屏，這裡先丟棄，content null 補空字串。
function normalizeRandomMessage(row: unknown): RandomMessage | null {
  if (!row || typeof row !== "object") return null;
  const message = row as Partial<RandomMessage>;
  if (typeof message.id !== "string" || message.id.length === 0) return null;
  if (typeof message.created_at !== "string" || message.created_at.length === 0) {
    return null;
  }
  return {
    ...(message as RandomMessage),
    content: typeof message.content === "string" ? message.content : "",
  };
}

function normalizeRandomMessages(rows: unknown): RandomMessage[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .map((row) => normalizeRandomMessage(row))
    .filter((message): message is RandomMessage => message !== null);
}

function throwIfBlockedWord(error: { message?: string } | null) {
  if (error?.message?.includes("Message contains blocked words.")) {
    throw new Error("訊息含有不適當用語，請修改後再送出。");
  }
  if (error?.message?.includes("Social exchange too early.")) {
    throw new Error(SOCIAL_EXCHANGE_GUARD_MESSAGE);
  }
}

export async function findOrJoinRandomMatch(newMatch = false) {
  // newMatch = true only on the explicit first press of "new match".
  // Polls while waiting must pass false, otherwise the #126 early-return
  // for a matched queue is what lets the first waiter enter the chat.
  // Fallback: if the server has not run the migration that adds
  // p_new_match yet, retry without the parameter so matching does not
  // break outright; the old-match bug then persists until the migration
  // is executed, but matching itself still works.
  const attempt = async () => {
    const withParam = await rpc.rpc("find_or_join_random_match", {
      p_new_match: newMatch,
    });
    if (!withParam.error) {
      return { result: (firstRow(withParam.data) ?? null) as RandomMatchResult | null, error: null };
    }
    const withoutParam = await rpc.rpc("find_or_join_random_match");
    if (withoutParam.error) return { result: null, error: withoutParam.error };
    return { result: (firstRow(withoutParam.data) ?? null) as RandomMatchResult | null, error: null };
  };

  const first = await attempt();
  if (!first.error) return first.result;

  // Dead stored session: the RPC ran unauthenticated and identity
  // resolution failed. Repair the session, re-bootstrap the (possibly
  // new) anonymous identity, and retry once.
  if (isAuthSessionError(first.error)) {
    const repaired = await repairAuthSession();
    if (repaired) {
      await ensureAnonymousPrincipal().catch(() => {});
      const second = await attempt();
      if (!second.error) return second.result;
      throw second.error;
    }
  }
  throw first.error;
}

export async function getAnonymousContactStatus(sessionId: string) {
  const { data, error } = await rpc.rpc("get_anonymous_contact_status", {
    p_session_id: sessionId,
  });
  if (error) throw error;
  return (firstRow(data) ?? null) as AnonymousContactStatus | null;
}

export async function requestAnonymousContact(sessionId: string) {
  const { data, error } = await rpc.rpc("request_anonymous_contact", {
    p_session_id: sessionId,
  });
  if (error) throw error;
  return (firstRow(data) ?? null) as AnonymousContactStatus | null;
}

export async function listMyAnonymousContacts() {
  const { data, error } = await rpc.rpc("list_my_anonymous_contacts");
  if (error) throw error;
  return (data ?? []) as AnonymousContact[];
}

export async function startAnonymousContactSession(contactId: string) {
  const { data, error } = await rpc.rpc("start_anonymous_contact_session", {
    p_contact_id: contactId,
  });
  if (error) throw error;
  return (firstRow(data) ?? null) as AnonymousContactSession | null;
}

export async function removeAnonymousContact(contactId: string) {
  const { data, error } = await rpc.rpc("remove_anonymous_contact", {
    p_contact_id: contactId,
  });
  if (error) throw error;
  return Boolean(data);
}

export async function leaveRandomQueue() {
  const { error } = await rpc.rpc("leave_random_queue");
  if (error) throw error;
}

export async function leaveRandomSession(sessionId: string) {
  const { data, error } = await rpc.rpc("leave_random_session", { p_session_id: sessionId });
  if (error) throw error;
  return firstRow(data) as { ended: boolean; session_id: string | null } | null;
}

export async function nextRandomMatch(sessionId: string) {
  const { data, error } = await rpc.rpc("next_random_match", { p_session_id: sessionId });
  if (error) throw error;
  return (firstRow(data) ?? null) as RandomMatchResult | null;
}

export async function blockRandomUser(sessionId: string) {
  const { data, error } = await rpc.rpc("block_random_user", { p_session_id: sessionId });
  if (error) throw error;
  return (firstRow(data) ?? null) as { blocked: boolean; session_ended: boolean } | null;
}

export async function reportRandomUser(
  sessionId: string,
  category: RandomReportCategory,
  description?: string | null,
  block = false
) {
  const { data, error } = await rpc.rpc("report_random_user", {
    p_session_id: sessionId,
    p_category: category,
    p_description: description ?? null,
    p_block: block,
  });
  if (error) throw error;
  return (firstRow(data) ?? null) as {
    report_id: string;
    status: string;
    created_at: string;
    blocked: boolean;
  } | null;
}

export async function listMyActiveRandomSessions() {
  const { data, error } = await rpc.rpc("list_my_active_random_sessions");
  if (error) throw error;
  return (data ?? []) as RandomSession[];
}

// 最近 7 天內已結束的隨機聊天室（供「結束後也能封鎖」用）。
// migration 還沒執行時 RPC 不存在會報錯，呼叫端要自己吞掉、當成沒有。
export async function listMyRecentRandomSessions() {
  const { data, error } = await rpc.rpc("list_my_recent_random_sessions");
  if (error) throw error;
  return (data ?? []) as RandomSession[];
}

export async function getMyRandomChatUnreadCount() {
  const { data, error } = await rpc.rpc("get_my_random_chat_unread_count");
  if (error) throw error;
  return Math.max(0, Number(data ?? 0));
}

// Native equivalent of the web SessionReadTracker: the native chat screen
// never called this, so opening a room (or replying in it) left the home
// unread badge up. Callers must swallow errors: marking read is best-effort
// and must never block reading or sending.
export async function markRandomSessionRead(sessionId: string) {
  const { error } = await rpc.rpc("mark_random_session_read", { p_session_id: sessionId });
  if (error) throw error;
  return true;
}

export async function getRandomSession(sessionId: string) {
  const { data, error } = await rpc.rpc("get_my_random_session_view", { p_session_id: sessionId });
  if (error) throw error;
  return (firstRow(data) ?? null) as RandomSession | null;
}

export async function listRandomMessages(sessionId: string, limit = 100) {
  const { data, error } = await rpc.rpc("list_random_messages", {
    p_session_id: sessionId,
    p_limit: limit,
    p_before_created_at: null,
    p_before_id: null,
    p_after_created_at: null,
    p_after_id: null,
  });
  if (error) throw error;
  return normalizeRandomMessages(data);
}

export async function listRandomMessagesAfter(
  sessionId: string,
  afterCreatedAt: string,
  afterId: string,
  limit = 100
) {
  const { data, error } = await rpc.rpc("list_random_messages", {
    p_session_id: sessionId,
    p_limit: limit,
    p_before_created_at: null,
    p_before_id: null,
    p_after_created_at: afterCreatedAt,
    p_after_id: afterId,
  });
  if (error) throw error;
  return normalizeRandomMessages(data);
}

export async function recallRandomMessage(messageId: string) {
  const { error } = await rpc.rpc("recall_random_message", { p_message_id: messageId });
  if (error) throw error;
}

export async function editRandomMessage(messageId: string, content: string) {
  const { error } = await rpc.rpc("edit_random_message", {
    p_message_id: messageId,
    p_content: content,
  });
  if (error) {
    throwIfBlockedWord(error);
    throw error;
  }
}

export async function getRandomMessageReplyPreview(sessionId: string, messageId: string) {
  const { data, error } = await rpc.rpc("get_random_message_reply_preview", {
    p_session_id: sessionId,
    p_message_id: messageId,
  });
  if (error) throw error;
  return (firstRow(data) ?? null) as {
    reply_message_id: string;
    reply_is_mine: boolean;
    reply_message_type: "text" | "image";
    reply_body: string | null;
    reply_media_path: string | null;
  } | null;
}

export async function sendRandomText(
  sessionId: string,
  content: string,
  replyToId?: string | null
) {
  // 聊滿一天前擋換社交 App（前端先擋給白話提示，後端觸發器同規則把關）。
  // 查不到聊天室時間就不在前端擋，交給後端判斷，避免誤擋正常送訊。
  if (containsSocialExchangeIntent(content)) {
    const session = await getRandomSession(sessionId).catch(() => null);
    // 重新配到也要再聊滿一天：窗從 matched_at 算，查不到退回 created_at。
    const matchedAt = session
      ? await rpc
          .from("random_chat_sessions")
          .select("matched_at")
          .eq("id", sessionId)
          .maybeSingle()
          .then((r: any) => r.data?.matched_at ?? null, () => null)
      : null;
    if (
      session &&
      isWithinSocialExchangeGuardWindow(
        resolveSocialExchangeGuardStart(matchedAt, session.created_at)
      )
    ) {
      throw new Error(SOCIAL_EXCHANGE_GUARD_MESSAGE);
    }
  }
  const { data, error } = await rpc.rpc("send_random_message", {
    p_session_id: sessionId,
    p_content: content,
    p_message_type: "text",
    p_media_path: null,
    p_media_mime: null,
    p_media_size: null,
    p_media_width: null,
    p_media_height: null,
    p_reply_to_message_id: replyToId ?? null,
  });
  if (error) {
    throwIfBlockedWord(error);
    throw error;
  }
  return normalizeRandomMessage(firstRow(data));
}

export type RandomChatMediaUpload = {
  path: string;
  mime: string;
  size: number;
  width: number;
  height: number;
};

export async function sendRandomImageMessage(
  sessionId: string,
  media: RandomChatMediaUpload,
  replyToId?: string | null
) {
  const { data, error } = await rpc.rpc("send_random_message", {
    p_session_id: sessionId,
    p_content: null,
    p_message_type: "image",
    p_media_path: media.path,
    p_media_mime: media.mime,
    p_media_size: media.size,
    p_media_width: media.width,
    p_media_height: media.height,
    p_reply_to_message_id: replyToId ?? null,
  });
  if (error) throw error;
  return normalizeRandomMessage(firstRow(data));
}

export async function uploadRandomChatImage(
  sessionId: string,
  userId: string,
  bytes: Uint8Array,
  extension: "jpg" | "png" | "webp"
) {
  const objectPath = `${sessionId}/${userId}/${randomObjectId()}.${extension}`;
  const { data, error } = await supabase.storage.from("chat-media").upload(objectPath, bytes, {
    contentType:
      extension === "png" ? "image/png" : extension === "webp" ? "image/webp" : "image/jpeg",
    cacheControl: "3600",
    upsert: false,
  });
  if (error) throw error;
  return data.path;
}

/**
 * Storage paths must use the effective anonymous identity, not necessarily
 * the current Supabase auth user. This differs after account binding or
 * anonymous-chat recovery.
 */
export async function resolveActiveRandomChatIdentityId(fallbackUserId: string) {
  const { data, error } = await rpc.rpc("resolve_active_anonymous_chat_identity");
  if (error || !data) return fallbackUserId;
  return data as string;
}

export async function removeRandomChatImage(path: string) {
  const { error } = await supabase.storage.from("chat-media").remove([path]);
  if (error) throw error;
}

export async function createRandomChatImageUrl(path: string, expiresIn = 300) {
  const { data, error } = await supabase.storage.from("chat-media").createSignedUrl(path, expiresIn);
  if (error) throw error;
  return data?.signedUrl ?? null;
}

function randomObjectId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}-${Math.random()
    .toString(36)
    .slice(2, 12)}`;
}

export async function getRandomIcebreaker(sessionId: string) {
  const { data, error } = await rpc.rpc("get_random_session_icebreaker", { p_session_id: sessionId });
  if (error) throw error;
  return (firstRow(data) ?? null) as {
    prompt: string;
    category: string;
    turn: number;
  } | null;
}

export async function advanceRandomIcebreaker(sessionId: string) {
  const { data, error } = await rpc.rpc("advance_random_chat_icebreaker", { p_session_id: sessionId });
  if (error) throw error;
  return (firstRow(data) ?? null) as {
    prompt: string;
    category: string;
    turn: number;
  } | null;
}
