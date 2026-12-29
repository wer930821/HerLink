import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { RealtimeChannel } from "@supabase/supabase-js";
import * as Clipboard from "expo-clipboard";
import * as ImagePicker from "expo-image-picker";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Linking,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { AppErrorFallback } from "../../components/AppErrorBoundary";
import { RandomChatImage } from "../../components/RandomChatImage";
import { ChatImageViewer } from "../../components/ChatImageViewer";
import { ChristmasDecor } from "../../components/ChristmasDecor";
import { LonelyStarBackground } from "../../components/LonelyStarBackground";
import { RandomReportModal } from "../../components/RandomReportModal";
import { VerifiedBadge } from "../../components/VerifiedBadge";
import { useAuth } from "../../context/auth";
import { getAnonymousAvatarOption } from "../../lib/anonymous";
import {
  prepareRandomChatImage,
  RandomChatImageError,
} from "../../lib/random-chat-media";
import {
  blockRandomUser,
  editRandomMessage,
  getAnonymousContactStatus,
  getRandomSession,
  leaveRandomSession,
  listMyActiveRandomSessions,
  listRandomMessages,
  listRandomMessagesAfter,
  markRandomSessionRead,
  nextRandomMatch,
  recallRandomMessage,
  requestAnonymousContact,
  RandomMessage,
  RandomReportCategory,
  RandomSession,
  removeRandomChatImage,
  reportRandomUser,
  sendRandomImageMessage,
  sendRandomText,
  uploadRandomChatImage,
  resolveActiveRandomChatIdentityId,
} from "../../lib/random-chat";
import { requestRandomSessionRecovery } from "../../lib/recovery";
import {
  EASTER_EGG_META,
  MILESTONE_EGGS,
  matchTextEasterEgg,
  timeEggKindForNow,
  type EasterEggKind,
} from "../../lib/easter-eggs";
import {
  ICEBREAKER_CATEGORIES,
  drawIcebreakerQuestion,
  type IcebreakerCategoryId,
} from "../../lib/icebreaker-questions";
import { setActiveChatSession } from "../../lib/native-push";
import { supabase } from "../../lib/supabase";
import { colors, radii, spacing, typography } from "../../theme";

type PendingImage = {
  uri: string;
  width: number;
  height: number;
  bytes: Uint8Array;
  size: number;
  mime: "image/jpeg";
};

// render 期出錯時顯示淺藍錯誤畫面＋重新載入，不要整頁黑屏。
export { AppErrorFallback as ErrorBoundary };

const MAX_DRAFT_LENGTH = 2000;
const TYPING_SEND_TIMEOUT_MS = 1800;
const TYPING_RECEIVE_TIMEOUT_MS = 3200;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function mergeMessages(current: RandomMessage[], incoming: RandomMessage[]) {
  const map = new Map(current.map((item) => [item.id, item] as const));
  for (const message of incoming) {
    map.set(message.id, message);
  }
  // 欄位偶爾缺失時排序不能 throw（updater 在 render 期執行，
  // throw 會整頁黑屏）；缺值當空字串排。
  return [...map.values()].sort((a, b) => {
    const byTime = (a.created_at ?? "").localeCompare(b.created_at ?? "");
    if (byTime !== 0) return byTime;
    return (a.id ?? "").localeCompare(b.id ?? "");
  });
}

function formatMessageTime(createdAt: string) {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("zh-TW", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function messageText(message: RandomMessage) {
  if (message.message_type === "image") {
    return "照片";
  }
  return message.content || "";
}

function replyQuote(message: RandomMessage) {
  if (!message.reply_to_message_id) {
    return null;
  }
  if (!message.reply_message_id) {
    return "原訊息已無法查看";
  }
  const owner = message.reply_is_mine ? "我" : "對方";
  const body =
    message.reply_message_type === "image"
      ? "照片"
      : (message.reply_body || "").slice(0, 60);
  return `${owner}：${body}`;
}

function friendlyError(error: unknown, fallback: string) {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" &&
          error &&
          "message" in error &&
          typeof (error as { message?: unknown }).message === "string"
        ? (error as { message: string }).message
        : String(error ?? "");
  const normalized = message.toLowerCase();
  if (normalized.includes("rate limit exceeded") || normalized.includes("too many attempts")) {
    return "操作太頻繁，請稍後再試。";
  }
  if (normalized.includes("this session is not available")) {
    return "這段對話目前不可用。";
  }
  if (normalized.includes("reply target is not available")) {
    return "REPLY_MISSING";
  }
  if (normalized.includes("message cannot be blank")) {
    return "訊息不能為空。";
  }
  if (normalized.includes("message is too long")) {
    return "訊息太長了，請縮短後再試。";
  }
  if (normalized.includes("unsupported media type")) {
    return "只支援 JPEG / PNG / WebP 圖片。";
  }
  if (normalized.includes("media size is not allowed")) {
    return "圖片大小超過限制（最大 5MB）。";
  }
  if (
    normalized.includes("media file was not found") ||
    normalized.includes("media file does not match")
  ) {
    return "照片上傳驗證失敗，請重新選取。";
  }
  if (normalized.includes("media path is not allowed")) {
    return "照片上傳路徑不合法。";
  }
  if (normalized.includes("unsupported report category")) {
    return "檢舉原因不合法，請重新選擇。";
  }
  if (normalized.includes("report description is too long")) {
    return "檢舉說明太長了，請縮短後再試。";
  }
  if (normalized.includes("your account is not available")) {
    return "目前帳號無法使用此功能。";
  }
  return fallback;
}

// 診斷用：傳照片失敗時，friendlyError 沒有對到的錯誤會被包成同一句
// 「照片傳送失敗，請稍後再試」，光看那句無法分辨是上傳被擋、送出被擋
// 還是網路問題。診斷版只在傳照片失敗且沒有對到已知原因時，才把原始
// 錯誤（截斷）附在通知後面，讓使用者截圖回報後能直接對到根因。
// 這個附註是暫時的診斷手段，根因修好後應該拿掉或改回一般訊息。
function rawErrorMessage(error: unknown) {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" &&
          error &&
          "message" in error &&
          typeof (error as { message?: unknown }).message === "string"
        ? (error as { message: string }).message
        : String(error ?? "");
  return message.replace(/\s+/g, " ").trim().slice(0, 200);
}

export default function RandomSessionScreen() {
  const params = useLocalSearchParams<{ sessionId?: string | string[] }>();
  const sessionId = useMemo(
    () => (Array.isArray(params.sessionId) ? params.sessionId[0] : params.sessionId),
    [params.sessionId]
  );
  const { user } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  // 告訴推播處理：這個聊天室正開著看，同聊天室的推播不要跳橫幅。
  useFocusEffect(
    useCallback(() => {
      setActiveChatSession(sessionId ?? null);
      return () => setActiveChatSession(null);
    }, [sessionId])
  );

  const [session, setSession] = useState<RandomSession | null>(null);
  const [messages, setMessages] = useState<RandomMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [icebreakerOpen, setIcebreakerOpen] = useState(false);
  const [icebreakerCategory, setIcebreakerCategory] = useState<IcebreakerCategoryId | "random">("random");
  const [icebreakerQuestion, setIcebreakerQuestion] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // 長按訊息選單提示：每台裝置只顯示一次（AsyncStorage 記住已看過）。
  const [showMenuTip, setShowMenuTip] = useState(false);
  // 其他聊天室未讀提醒：只顯示「不是這一間、且有未讀」的聊天室，
  // migration 還沒執行時 unread_count 是 undefined，就當成沒有未讀。
  const [otherUnread, setOtherUnread] = useState<RandomSession[]>([]);
  const [otherUnreadDismissed, setOtherUnreadDismissed] = useState(false);
  const [privateEggsAllowed, setPrivateEggsAllowed] = useState(false);
  const [easterEgg, setEasterEgg] = useState<EasterEggKind | null>(null);
  const [sending, setSending] = useState(false);
  const [mediaUploading, setMediaUploading] = useState(false);
  const [pendingImage, setPendingImage] = useState<PendingImage | null>(null);
  const [replyTarget, setReplyTarget] = useState<RandomMessage | null>(null);
  const [partnerTyping, setPartnerTyping] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [messageMenu, setMessageMenu] = useState<RandomMessage | null>(null);
  const [editTarget, setEditTarget] = useState<RandomMessage | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [messageActionBusy, setMessageActionBusy] = useState(false);
  const [viewerPath, setViewerPath] = useState<string | null>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [appDialog, setAppDialog] = useState<{
    title: string;
    body?: string;
    buttons: {
      label: string;
      kind?: "cancel" | "primary" | "destructive";
      onPress?: () => void;
    }[];
  } | null>(null);
  const showAppDialog = useCallback(
    (
      title: string,
      body: string | undefined,
      buttons: {
        label: string;
        kind?: "cancel" | "primary" | "destructive";
        onPress?: () => void;
      }[]
    ) => {
      setAppDialog({ title, body, buttons });
    },
    []
  );
  const [sessionRecoveryCode, setSessionRecoveryCode] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [contactState, setContactState] = useState<{ status: "pending" | "active"; my_approved: boolean; partner_approved: boolean } | null>(null);

  const showSessionRecoveryCode = async () => {
    if (!sessionId) return;
    setMenuOpen(false);
    setBusyAction("recovery");
    try {
      const row = await requestRandomSessionRecovery(sessionId);
      setSessionRecoveryCode(row.recovery_code);
    } catch (error) {
      showAppDialog("無法取得恢復碼", error instanceof Error ? error.message : "請稍後再試。", [{ label: "好" }]);
    } finally {
      setBusyAction(null);
    }
  };

  // 網站版彩蛋是所有使用者都可用，原生版之前誤用管理員檢查
  // （can_use_chat_assistant）當開關，導致一般身分寄晚安、企鵝都不跳。
  // 改為所有使用者都可用，與網站版一致。
  useEffect(() => {
    setPrivateEggsAllowed(true);
  }, [user?.id]);

  // 長按訊息選單提示：每台裝置只顯示一次。
  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem("herlink:message-menu-tip-seen")
      .then((seen) => {
        if (!cancelled && seen !== "1") setShowMenuTip(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const dismissMenuTip = useCallback(() => {
    setShowMenuTip(false);
    AsyncStorage.setItem("herlink:message-menu-tip-seen", "1").catch(() => undefined);
  }, []);

  const messagesRef = useRef<RandomMessage[]>([]);
  const easterEggLastPlaybackAtRef = useRef(0);
  const easterEggPlayedMessageIdsRef = useRef<Set<string>>(new Set());
  const easterEggPlayedMilestonesRef = useRef<Set<EasterEggKind>>(new Set());
  const easterEggTimePlayedRef = useRef(false);
  const easterEggInitialCountRef = useRef<number | null>(null);
  const easterEggInitialLoadDoneRef = useRef(false);
  const easterEggLoadDoneRef = useRef(false);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const triggerEasterEgg = useCallback((kind: EasterEggKind, options?: { record?: boolean; minGapMs?: number }) => {
    if (!privateEggsAllowed) return;
    const now = Date.now();
    if (options?.minGapMs && now - easterEggLastPlaybackAtRef.current < options.minGapMs) return;
    easterEggLastPlaybackAtRef.current = now;
    setEasterEgg(kind);
    const duration = kind === "eternal_bond" ? 12000 : 4600;
    setTimeout(() => setEasterEgg((current) => current === kind ? null : current), duration);
    // Record to the backend so the partner's web client can play it via
    // its pending-event sync and the collection can unlock in real time.
    // Best-effort: a failed record must not block the local playback, and
    // the collection backfill still unlocks from message history.
    if (options?.record !== false && sessionId) {
      const milestoneKinds = new Set<EasterEggKind>([
        ...MILESTONE_EGGS.map((item) => item.kind),
        "balanced100", "daily200", "meet10", "eternal_bond", "streak3", "streak7",
      ]);
      void (supabase as any).rpc("record_chat_easter_egg_event", {
        p_session_id: sessionId,
        p_egg_kind: kind,
        p_trigger_type: milestoneKinds.has(kind) ? "milestone" : "text",
      }).catch(() => {});
    }
  }, [privateEggsAllowed, sessionId]);

  // Phase 2, receiver side: play text eggs from incoming partner messages.
  // Historical messages loaded on first mount are marked seen without
  // playing, so opening an old chat does not replay a wall of eggs.
  useEffect(() => {
    if (!privateEggsAllowed || !easterEggLoadDoneRef.current) return;
    if (!easterEggInitialLoadDoneRef.current) {
      for (const item of messages) easterEggPlayedMessageIdsRef.current.add(item.id);
      easterEggInitialLoadDoneRef.current = true;
      return;
    }
    for (const item of messages) {
      if (easterEggPlayedMessageIdsRef.current.has(item.id)) continue;
      easterEggPlayedMessageIdsRef.current.add(item.id);
      if (item.is_mine || item.message_type === "image" || item.recalled_at) continue;
      const kind = matchTextEasterEgg(item.content || "", false);
      if (kind) triggerEasterEgg(kind, { record: false, minGapMs: 12000 });
    }
  }, [messages, privateEggsAllowed, triggerEasterEgg]);

  // Phase 2, milestone side: play a milestone egg once when the session
  // message count crosses its threshold after the initial load.
  useEffect(() => {
    if (!privateEggsAllowed || !easterEggLoadDoneRef.current || messages.length === 0) return;
    if (easterEggInitialCountRef.current === null) {
      easterEggInitialCountRef.current = messages.length;
      return;
    }
    const previous = easterEggInitialCountRef.current;
    if (messages.length <= previous) return;
    easterEggInitialCountRef.current = messages.length;
    for (const item of MILESTONE_EGGS) {
      if (previous < item.count && messages.length >= item.count && !easterEggPlayedMilestonesRef.current.has(item.kind)) {
        easterEggPlayedMilestonesRef.current.add(item.kind);
        triggerEasterEgg(item.kind, { record: true });
        break;
      }
    }
  }, [messages, privateEggsAllowed, triggerEasterEgg]);

  // Phase 2, time side: play at most once per chat screen mount, never
  // per message (that was the web weekend bug fixed in #129).
  useEffect(() => {
    if (!privateEggsAllowed || !session || easterEggTimePlayedRef.current) return;
    const kind = timeEggKindForNow();
    if (!kind) return;
    easterEggTimePlayedRef.current = true;
    triggerEasterEgg(kind, { record: true });
  }, [privateEggsAllowed, session, triggerEasterEgg]);

  const channelRef = useRef<RealtimeChannel | null>(null);
  const listRef = useRef<FlatList<RandomMessage> | null>(null);
  const stickToBottomRef = useRef(true);
  const lastContentHeightRef = useRef(0);
  const userDraggingRef = useRef(false);
  const initialScrollDoneRef = useRef<string | null>(null);
  const markReadInFlightRef = useRef(false);
  const markReadQueuedRef = useRef(false);
  const lastMarkReadRef = useRef<{ sessionId: string; at: number } | null>(null);

  // Mirror the web SessionReadTracker (15s dedupe): being inside the room
  // means the messages on screen have been read, even if the user only
  // replies and never scrolls. Failures are swallowed on purpose.
  const markCurrentSessionRead = useCallback(() => {
    if (!sessionId) return;
    const last = lastMarkReadRef.current;
    if (last?.sessionId === sessionId && Date.now() - last.at < 15_000) return;
    if (markReadInFlightRef.current) {
      markReadQueuedRef.current = true;
      return;
    }
    markReadInFlightRef.current = true;
    void markRandomSessionRead(sessionId)
      .then(() => {
        lastMarkReadRef.current = { sessionId, at: Date.now() };
      })
      .catch(() => undefined)
      .finally(() => {
        markReadInFlightRef.current = false;
        if (markReadQueuedRef.current) {
          markReadQueuedRef.current = false;
          markCurrentSessionRead();
        }
      });
  }, [sessionId]);
  const latestCursorRef = useRef<{ created_at: string; id: string } | null>(null);
  const syncInFlightRef = useRef(false);
  const syncQueuedRef = useRef(false);
  const typingSenderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingReceiverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingReceiverDeadlineRef = useRef<number | null>(null);
  const typingActiveRef = useRef(false);
  const replyFallbackRef = useRef(false);
  const realtimeReadyRef = useRef(false);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isEnded = session?.status === "ended";
  const isActive = session?.status === "active";
  const partnerName = session?.partner_anonymous_display_name || "匿名對象";
  const partnerVerified = session?.partner_verified ?? false;
  const avatarOption = getAnonymousAvatarOption(session?.partner_anonymous_avatar);

  const goWaiting = useCallback(
    (auto = false) => {
      router.replace({ pathname: "/random", params: auto ? { auto: "1" } : {} } as never);
    },
    [router]
  );

  const refreshSession = useCallback(async () => {
    if (!sessionId) {
      return null;
    }
    const next = await getRandomSession(sessionId);
    setSession(next);
    return next;
  }, [sessionId]);

  const updateCursor = useCallback((list: RandomMessage[]) => {
    if (list.length === 0) {
      return;
    }
    const sorted = [...list].sort(
      (a, b) =>
        (a.created_at ?? "").localeCompare(b.created_at ?? "") ||
        (a.id ?? "").localeCompare(b.id ?? "")
    );
    const last = sorted[sorted.length - 1];
    const current = latestCursorRef.current;
    if (
      !current ||
      last.created_at > current.created_at ||
      (last.created_at === current.created_at && last.id > current.id)
    ) {
      latestCursorRef.current = { created_at: last.created_at, id: last.id };
    }
  }, []);

  const syncMessagesAfterCursor = useCallback(async () => {
    if (!sessionId) {
      return;
    }
    if (syncInFlightRef.current) {
      syncQueuedRef.current = true;
      return;
    }
    syncInFlightRef.current = true;
    try {
      const cursor = latestCursorRef.current;
      const incoming = cursor
        ? await listRandomMessagesAfter(sessionId, cursor.created_at, cursor.id, 100)
        : await listRandomMessages(sessionId, 100);
      if (incoming.length > 0) {
        setMessages((current) => mergeMessages(current, incoming));
        updateCursor(incoming);
        markCurrentSessionRead();
      }
    } catch {
      // Realtime is best-effort; the next INSERT or a manual reload retries it.
    } finally {
      syncInFlightRef.current = false;
      if (syncQueuedRef.current) {
        syncQueuedRef.current = false;
        void syncMessagesAfterCursor();
      }
    }
  }, [markCurrentSessionRead, sessionId, updateCursor]);

  const resyncRecentMessages = useCallback(async () => {
    if (!sessionId) {
      return;
    }
    try {
      const recent = await listRandomMessages(sessionId, 100);
      if (recent.length > 0) {
        setMessages((current) => mergeMessages(current, recent));
        updateCursor(recent);
        markCurrentSessionRead();
      }
    } catch {
      // Realtime resync is best-effort; a manual reload retries it.
    }
  }, [markCurrentSessionRead, sessionId, updateCursor]);

  const loadAll = useCallback(async () => {
    if (!sessionId) {
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const [next, initialMessages] = await Promise.all([
        getRandomSession(sessionId),
        listRandomMessages(sessionId, 100),
      ]);
      if (!next) {
        setLoadError("找不到這段聊天。");
        return;
      }
      setSession(next);
      setMessages(initialMessages);
      easterEggLoadDoneRef.current = true;
      updateCursor(initialMessages);
      markCurrentSessionRead();
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "無法載入這段聊天。");
    } finally {
      setLoading(false);
    }
  }, [markCurrentSessionRead, sessionId, updateCursor]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // 進聊天室捲到底：訊息一次載入最多 100 則、每則高度不一，FlatList
  // 邊捲邊量測，單一次 scrollToEnd 會停在估計的底部上方。載入完成後
  // 在短時間內補捲幾次，等量測穩定下來就真的到底了。
  useEffect(() => {
    if (loading || messages.length === 0 || !sessionId) {
      return;
    }
    if (initialScrollDoneRef.current === sessionId) {
      return;
    }
    initialScrollDoneRef.current = sessionId;
    stickToBottomRef.current = true;
    const timers = [0, 120, 350, 700].map((delay) =>
      setTimeout(() => {
        if (stickToBottomRef.current) {
          listRef.current?.scrollToEnd({ animated: false });
        }
      }, delay)
    );
    return () => {
      timers.forEach(clearTimeout);
    };
  }, [loading, messages.length, sessionId]);

  const clearTypingSenderTimer = useCallback(() => {
    if (typingSenderTimerRef.current) {
      clearTimeout(typingSenderTimerRef.current);
      typingSenderTimerRef.current = null;
    }
  }, []);

  const clearTypingReceiverTimer = useCallback(() => {
    if (typingReceiverTimerRef.current) {
      clearTimeout(typingReceiverTimerRef.current);
      typingReceiverTimerRef.current = null;
    }
  }, []);

  const sendTypingState = useCallback(async (typing: boolean) => {
    const channel = channelRef.current;
    if (!channel) {
      return;
    }
    try {
      await channel.send({ type: "broadcast", event: "typing", payload: { typing } });
    } catch {
      // Typing is best-effort; it never writes to the database.
    }
  }, []);

  const stopTyping = useCallback(() => {
    clearTypingSenderTimer();
    if (!typingActiveRef.current) {
      return;
    }
    typingActiveRef.current = false;
    void sendTypingState(false);
  }, [clearTypingSenderTimer, sendTypingState]);

  const handleDraftChange = useCallback(
    (text: string) => {
      setDraft(text);
      if (!isActive) {
        return;
      }
      if (!typingActiveRef.current) {
        typingActiveRef.current = true;
        void sendTypingState(true);
      }
      clearTypingSenderTimer();
      typingSenderTimerRef.current = setTimeout(() => {
        typingSenderTimerRef.current = null;
        if (typingActiveRef.current) {
          typingActiveRef.current = false;
          void sendTypingState(false);
        }
      }, TYPING_SEND_TIMEOUT_MS);
    },
    [clearTypingSenderTimer, isActive, sendTypingState]
  );

  const clearPartnerTyping = useCallback(() => {
    clearTypingReceiverTimer();
    typingReceiverDeadlineRef.current = null;
    setPartnerTyping(false);
  }, [clearTypingReceiverTimer]);

  const armPartnerTypingTimeout = useCallback(() => {
    clearTypingReceiverTimer();
    const deadline = Date.now() + TYPING_RECEIVE_TIMEOUT_MS;
    typingReceiverDeadlineRef.current = deadline;
    typingReceiverTimerRef.current = setTimeout(() => {
      typingReceiverTimerRef.current = null;
      if (typingReceiverDeadlineRef.current === deadline) {
        typingReceiverDeadlineRef.current = null;
        setPartnerTyping(false);
      }
    }, TYPING_RECEIVE_TIMEOUT_MS);
  }, [clearTypingReceiverTimer]);

  const refreshContactStatus = useCallback(async () => {
    if (!sessionId) return;
    try {
      setContactState(await getAnonymousContactStatus(sessionId));
    } catch {
      // Contact status is secondary to chat delivery.
    }
  }, [sessionId]);

  const broadcastRefresh = useCallback(async (reason: string) => {
    const channel = channelRef.current;
    if (!channel || !realtimeReadyRef.current) return;
    try {
      await channel.send({ type: "broadcast", event: "refresh", payload: { reason } });
    } catch {
      // Database writes remain authoritative; refresh broadcast is best-effort.
    }
  }, []);

  useEffect(() => {
    if (!sessionId) return;

    let disposed = false;
    let starting = false;

    const syncRealtimeAuth = async () => {
      const { data } = await supabase.auth.getSession();
      if (data.session?.access_token) {
        await supabase.realtime.setAuth(data.session.access_token);
      }
    };

    const startRealtime = async () => {
      if (disposed || starting) return;
      starting = true;
      await syncRealtimeAuth().catch(() => undefined);
      if (disposed) return;

      if (channelRef.current) {
        await supabase.removeChannel(channelRef.current).catch(() => undefined);
        channelRef.current = null;
      }

      const channel = supabase
        .channel(`random-chat-${sessionId}`)
        .on("broadcast", { event: "refresh" }, (message) => {
          const reason = (message as { payload?: { reason?: unknown } } | undefined)?.payload
            ?.reason;
          if (reason === "message-updated") {
            void resyncRecentMessages();
          }
          void syncMessagesAfterCursor();
          void refreshSession().catch(() => undefined);
          void refreshContactStatus();
        })
        .on("broadcast", { event: "typing" }, (message) => {
          const typing = Boolean(
            (message as { payload?: { typing?: unknown } } | undefined)?.payload?.typing
          );
          if (!typing) {
            clearPartnerTyping();
            return;
          }
          setPartnerTyping(true);
          armPartnerTypingTimeout();
        })
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "random_chat_messages",
            filter: `session_id=eq.${sessionId}`,
          },
          () => {
            void resyncRecentMessages();
          }
        )
        .subscribe((status) => {
          if (status === "SUBSCRIBED") {
            starting = false;
            realtimeReadyRef.current = true;
            if (reconnectTimerRef.current) {
              clearTimeout(reconnectTimerRef.current);
              reconnectTimerRef.current = null;
            }
            void syncMessagesAfterCursor();
            void refreshSession().catch(() => undefined);
            return;
          }

          if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            starting = false;
            realtimeReadyRef.current = false;
            void syncMessagesAfterCursor();
            void refreshSession().catch(() => undefined);
            void syncRealtimeAuth();

            if (!reconnectTimerRef.current) {
              reconnectTimerRef.current = setTimeout(() => {
                reconnectTimerRef.current = null;
                if (!disposed && !realtimeReadyRef.current) {
                  void startRealtime();
                }
              }, 8000);
            }
          }

          if (status === "CLOSED") {
            starting = false;
            realtimeReadyRef.current = false;
            void syncMessagesAfterCursor();
            void refreshSession().catch(() => undefined);
            if (!reconnectTimerRef.current && !disposed) {
              reconnectTimerRef.current = setTimeout(() => {
                reconnectTimerRef.current = null;
                if (!disposed && !realtimeReadyRef.current) void startRealtime();
              }, 3000);
            }
          }
        });

      channelRef.current = channel;
    };

    void startRealtime();

    return () => {
      disposed = true;
      realtimeReadyRef.current = false;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (channelRef.current) {
        void supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
      clearTypingSenderTimer();
      clearTypingReceiverTimer();
    };
  }, [
    armPartnerTypingTimeout,
    clearPartnerTyping,
    clearTypingReceiverTimer,
    clearTypingSenderTimer,
    refreshContactStatus,
    refreshSession,
    sessionId,
    syncMessagesAfterCursor,
  ]);

  useEffect(() => {
    if (!sessionId) return;

    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const syncNow = () => {
      if (disposed) return;
      void syncMessagesAfterCursor();
      void refreshSession().catch(() => undefined);
      void refreshContactStatus();
    };

    const schedule = () => {
      if (disposed) return;
      timer = setTimeout(() => {
        syncNow();
        schedule();
      }, realtimeReadyRef.current ? 15000 : 3000);
    };

    schedule();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        syncNow();
        if (!realtimeReadyRef.current && !reconnectTimerRef.current) {
          reconnectTimerRef.current = setTimeout(() => {
            reconnectTimerRef.current = null;
            if (!disposed && !realtimeReadyRef.current) void syncNow();
          }, 500);
        }
      }
    });

    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      subscription.remove();
    };
  }, [refreshContactStatus, refreshSession, sessionId, syncMessagesAfterCursor]);

  useEffect(() => {
    void refreshContactStatus();
  }, [refreshContactStatus]);

  // 其他聊天室未讀提醒：進到某一間時查一次，之後每 30 秒再查一次，
  // 有新訊息的其他間才會出現橫幅，點橫幅就跳到那一間（多間時先回列表）。
  // 查不到或 migration 還沒執行時就靜靜不顯示，不要因為提醒壞掉而擋聊天。
  useEffect(() => {
    if (!sessionId) return;
    let disposed = false;
    setOtherUnreadDismissed(false);
    const check = async () => {
      try {
        const rows = await listMyActiveRandomSessions();
        if (disposed) return;
        setOtherUnread(
          rows.filter(
            (row) => row.id !== sessionId && Math.max(0, Number(row.unread_count ?? 0)) > 0
          )
        );
      } catch {
        // 提醒查不到時不擋聊天，維持原本畫面。
      }
    };
    void check();
    const timer = setInterval(check, 30000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [sessionId]);

  const startReply = useCallback((message: RandomMessage) => {
    if (message.recalled_at) return;
    setReplyTarget(message);
    setNotice(null);
  }, []);

  const clearReply = useCallback(() => {
    setReplyTarget(null);
  }, []);

  const openMessageMenu = useCallback((message: RandomMessage) => {
    if (message.recalled_at) return;
    setMessageMenu(message);
  }, []);

  const handleRecallMessage = useCallback(
    (message: RandomMessage) => {
      setMessageMenu(null);
      showAppDialog("收回訊息", "收回後，對方只會看到「此訊息已收回」。", [
        { label: "取消", kind: "cancel" },
        {
          label: "收回",
          kind: "destructive",
          onPress: () => {
            void (async () => {
              try {
                await recallRandomMessage(message.id);
                const recalledAt = new Date().toISOString();
                setMessages((current) =>
                  current.map((item) =>
                    item.id === message.id ? { ...item, recalled_at: recalledAt } : item
                  )
                );
                setReplyTarget((current) => (current?.id === message.id ? null : current));
                void broadcastRefresh("message-updated");
              } catch (error) {
                setNotice(friendlyError(error, "目前無法收回訊息，請稍後再試。"));
              }
            })();
          },
        },
      ]);
    },
    [broadcastRefresh, showAppDialog]
  );

  const openEditMessage = useCallback((message: RandomMessage) => {
    setMessageMenu(null);
    setEditTarget(message);
    setEditDraft(message.content || "");
  }, []);

  const handleSaveEdit = useCallback(async () => {
    if (!editTarget || messageActionBusy) return;
    const next = editDraft.trim();
    if (!next) {
      setNotice("訊息不能空白。");
      return;
    }
    if (next.length > MAX_DRAFT_LENGTH) {
      setNotice("訊息請控制在 2000 字以內。");
      return;
    }
    if (next === (editTarget.content || "").trim()) {
      setEditTarget(null);
      return;
    }
    setMessageActionBusy(true);
    try {
      await editRandomMessage(editTarget.id, next);
      setMessages((current) =>
        current.map((item) => (item.id === editTarget.id ? { ...item, content: next } : item))
      );
      setEditTarget(null);
      void broadcastRefresh("message-updated");
    } catch (error) {
      setNotice(friendlyError(error, "目前無法編輯訊息，請稍後再試。"));
    } finally {
      setMessageActionBusy(false);
    }
  }, [editTarget, editDraft, messageActionBusy, broadcastRefresh]);

  const scrollToBottom = useCallback(() => {
    stickToBottomRef.current = true;
    requestAnimationFrame(() => {
      listRef.current?.scrollToEnd({ animated: true });
    });
  }, []);

  // On Android the keyboard overlays the layout instead of resizing it, so
  // track its height to pad the screen (see the root style below) and keep
  // the message list glued to the bottom while it opens/closes.
  useEffect(() => {
    const showSub = Keyboard.addListener("keyboardDidShow", (e) => {
      setKeyboardHeight(e.endCoordinates?.height ?? 0);
      if (stickToBottomRef.current) {
        setTimeout(() => {
          listRef.current?.scrollToEnd({ animated: true });
        }, 60);
        setTimeout(() => {
          listRef.current?.scrollToEnd({ animated: false });
        }, 300);
      }
    });
    const hideSub = Keyboard.addListener("keyboardDidHide", () => {
      setKeyboardHeight(0);
      if (stickToBottomRef.current) {
        setTimeout(() => {
          listRef.current?.scrollToEnd({ animated: false });
        }, 60);
      }
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const appendSentMessage = useCallback(
    (message: RandomMessage | null | undefined) => {
      if (!message) {
        return;
      }
      setMessages((current) => mergeMessages(current, [message]));
      updateCursor([message]);
      scrollToBottom();
    },
    [scrollToBottom, updateCursor]
  );

  const sendText = useCallback(
    async (contentOverride?: string) => {
      if (!sessionId || !isActive || sending || mediaUploading || pendingImage) {
        return;
      }
      const content = (contentOverride ?? draft).trim();
      if (!content || content.length > MAX_DRAFT_LENGTH) {
        if (content.length > MAX_DRAFT_LENGTH) {
          setNotice("訊息太長了，請縮短後再試。");
        }
        return;
      }

      const attempt = async (replyId: string | null): Promise<boolean> => {
        let sent: RandomMessage | null;
        try {
          sent = await sendRandomText(sessionId, content, replyId);
        } catch (error) {
          const friendly = friendlyError(error, "訊息傳送失敗，請稍後再試。");
          if (friendly === "REPLY_MISSING" && replyId) {
            setReplyTarget(null);
            setNotice("原訊息已不存在，已改為直接送出。");
            return attempt(null);
          }
          setNotice(friendly);
          return false;
        }
        // 伺服器已確認收到，先清輸入框與回覆目標：訊息已經進去了，
        // 後續副作用（顯示、已讀、彩蛋、刷新）就算出錯，也不再當成傳送失敗。
        // 否則使用者會看到失敗提示、輸入框還留著字，再按一次就重複送出。
        setDraft("");
        setReplyTarget(null);
        setNotice(null);
        try {
          appendSentMessage(sent);
          markCurrentSessionRead();
          if (privateEggsAllowed) {
            const partnerLaugh = [...messagesRef.current].reverse().find((item) => !item.is_mine && item.message_type !== "image");
            const kind = matchTextEasterEgg(content, Boolean(partnerLaugh && /哈{2,}/.test(partnerLaugh.content || "")));
            if (kind) triggerEasterEgg(kind, { record: true });
          }
          void broadcastRefresh("message");
        } catch {
          // Best-effort: the message is already on the server and will
          // arrive via realtime sync even if local post-processing fails.
        }
        return true;
      };

      setSending(true);
      stopTyping();
      try {
        const replyId = replyFallbackRef.current ? null : (replyTarget?.id ?? null);
        replyFallbackRef.current = false;
        await attempt(replyId);
      } finally {
        setSending(false);
      }
    },
    [
      appendSentMessage,
      broadcastRefresh,
      draft,
      isActive,
      markCurrentSessionRead,
      mediaUploading,
      pendingImage,
      replyTarget?.id,
      sending,
      sessionId,
      stopTyping,
    ]
  );

  const drawIcebreaker = useCallback((categoryId: IcebreakerCategoryId | "random") => {
    const drawn = drawIcebreakerQuestion(categoryId, icebreakerQuestion);
    setIcebreakerCategory(categoryId);
    setIcebreakerQuestion(drawn.question);
  }, [icebreakerQuestion]);

  const openIcebreaker = useCallback(() => {
    if (!icebreakerQuestion) {
      drawIcebreaker("random");
    }
    setIcebreakerOpen(true);
  }, [drawIcebreaker, icebreakerQuestion]);

  const sendIcebreaker = useCallback(async () => {
    if (!icebreakerQuestion) return;
    setIcebreakerOpen(false);
    await sendText(`⭐ 孤星出題：${icebreakerQuestion}`);
    setIcebreakerQuestion(null);
  }, [icebreakerQuestion, sendText]);

  const pickImage = useCallback(async () => {
    if (!isActive || mediaUploading) {
      return;
    }
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        showAppDialog("需要相簿權限", "請允許存取相簿後再傳送照片。", [{ label: "好" }]);
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: false,
        quality: 1,
        selectionLimit: 1,
      });
      if (result.canceled) {
        return;
      }
      const asset = result.assets[0];
      if (typeof asset.fileSize === "number" && asset.fileSize > MAX_IMAGE_BYTES) {
        setNotice("圖片超過 5MB 限制，請選擇較小的圖片。");
        return;
      }
      const prepared = await prepareRandomChatImage({
        uri: asset.uri,
        width: asset.width,
        height: asset.height,
        fileName: asset.fileName,
        mimeType: asset.mimeType,
      });
      setPendingImage({
        uri: prepared.uri,
        width: prepared.width,
        height: prepared.height,
        bytes: prepared.bytes,
        size: prepared.size,
        mime: prepared.mime,
      });
      setNotice(null);
    } catch (error) {
      if (error instanceof RandomChatImageError) {
        setNotice(error.message);
      } else {
        setNotice("照片無法讀取，請稍後再試。");
      }
    }
  }, [isActive, mediaUploading]);

  const sendImage = useCallback(async () => {
    if (!sessionId || !user?.id || !isActive || !pendingImage || mediaUploading || sending) {
      return;
    }
    const image = pendingImage;

    const attempt = async (replyId: string | null): Promise<boolean> => {
      let path: string | null = null;
      let stage = "上傳";
      try {
        const activeIdentityId = await resolveActiveRandomChatIdentityId(user.id);
        path = await uploadRandomChatImage(sessionId, activeIdentityId, image.bytes, "jpg");
        stage = "送出";
        const sent = await sendRandomImageMessage(
          sessionId,
          {
            path,
            mime: image.mime,
            size: image.size,
            width: image.width,
            height: image.height,
          },
          replyId
        );
        appendSentMessage(sent);
        markCurrentSessionRead();
        void broadcastRefresh("message");
        setPendingImage(null);
        setReplyTarget(null);
        return true;
      } catch (error) {
        if (path) {
          await removeRandomChatImage(path).catch(() => undefined);
        }
        const friendly = friendlyError(error, "照片傳送失敗，請稍後再試。");
        if (friendly === "REPLY_MISSING" && replyId) {
          setReplyTarget(null);
          setNotice("原訊息已不存在，已改為直接傳送照片。");
          return attempt(null);
        }
        if (friendly === "照片傳送失敗，請稍後再試。") {
          const raw = rawErrorMessage(error);
          setNotice(
            raw
              ? `照片傳送失敗（診斷：${stage}階段：${raw}），請截圖回報。`
              : friendly
          );
        } else {
          setNotice(friendly);
        }
        return false;
      }
    };

    setMediaUploading(true);
    stopTyping();
    try {
      const replyId = replyFallbackRef.current ? null : (replyTarget?.id ?? null);
      replyFallbackRef.current = false;
      await attempt(replyId);
    } finally {
      setMediaUploading(false);
    }
  }, [
    appendSentMessage,
    broadcastRefresh,
    isActive,
    markCurrentSessionRead,
    mediaUploading,
    pendingImage,
    replyTarget?.id,
    sending,
    sessionId,
    stopTyping,
    user?.id,
  ]);

  const leaveChat = useCallback(() => {
    if (!sessionId) {
      return;
    }
    showAppDialog("離開聊天室", "離開後就無法再繼續這段對話。", [
      { label: "先不要", kind: "cancel" },
      {
        label: "離開",
        kind: "destructive",
        onPress: () =>
          void (async () => {
            setBusyAction("leave");
            try {
              stopTyping();
              clearPartnerTyping();
              await leaveRandomSession(sessionId);
              await broadcastRefresh("session-ended");
              goWaiting(false);
            } catch (error) {
              setNotice(friendlyError(error, "目前無法離開聊天室，請稍後再試。"));
            } finally {
              setBusyAction(null);
              setMenuOpen(false);
            }
          })(),
      },
    ]);
  }, [broadcastRefresh, clearPartnerTyping, goWaiting, sessionId, stopTyping]);

  const toggleAnonymousContact = useCallback(async () => {
    if (!sessionId || contactState?.status === "active" || (contactState?.my_approved && !contactState.partner_approved)) {
      return;
    }
    setBusyAction("contact");
    setNotice(null);
    try {
      const result = await requestAnonymousContact(sessionId);
      setContactState(result);
      await broadcastRefresh("contact");
      setNotice(
        result?.status === "active"
          ? "你們已成為匿名聯絡人，之後可以再次聊天。"
          : "已送出匿名聯絡邀請，等對方也同意後才會保留聯絡。"
      );
    } catch (error) {
      setNotice(friendlyError(error, "目前無法保留匿名聯絡，請稍後再試。"));
    } finally {
      setBusyAction(null);
    }
  }, [broadcastRefresh, contactState, sessionId]);

  const goNext = useCallback(() => {
    if (!sessionId) {
      return;
    }
    showAppDialog("換下一位", "會先結束目前對話，再開始尋找新的聊天對象。", [
      { label: "先不要", kind: "cancel" },
      {
        label: "換下一位",
        kind: "primary",
        onPress: () =>
          void (async () => {
            setBusyAction("next");
            try {
              stopTyping();
              clearPartnerTyping();
              setReplyTarget(null);
              const result = await nextRandomMatch(sessionId);
              if (result?.status === "matched" && result.session_id) {
                router.replace({
                  pathname: "/random-session/[sessionId]",
                  params: { sessionId: result.session_id },
                } as never);
              } else {
                goWaiting(true);
              }
            } catch (error) {
              setNotice(friendlyError(error, "目前無法切換到下一位，請稍後再試。"));
            } finally {
              setBusyAction(null);
              setMenuOpen(false);
            }
          })(),
      },
    ]);
  }, [clearPartnerTyping, goWaiting, router, sessionId, stopTyping]);

  const doBlock = useCallback(() => {
    if (!sessionId) {
      return;
    }
    showAppDialog("封鎖對象", "封鎖後無法再與對方配對或繼續對話，對方不會收到通知。", [
      { label: "先不要", kind: "cancel" },
      {
        label: "確認封鎖",
        kind: "destructive",
        onPress: () =>
          void (async () => {
            setBusyAction("block");
            try {
              stopTyping();
              clearPartnerTyping();
              await blockRandomUser(sessionId);
              setMenuOpen(false);
              showAppDialog("已封鎖", "已封鎖對方並結束這段對話。", [{ label: "好" }]);
              goWaiting(false);
            } catch (error) {
              setNotice(friendlyError(error, "目前無法封鎖這位使用者，請稍後再試。"));
            } finally {
              setBusyAction(null);
            }
          })(),
      },
    ]);
  }, [clearPartnerTyping, goWaiting, sessionId, stopTyping]);

  const submitReport = useCallback(
    async (payload: { category: RandomReportCategory; description: string }) => {
      if (!sessionId) {
        return;
      }
      try {
        await reportRandomUser(
          sessionId,
          payload.category,
          payload.description.trim().length > 0 ? payload.description.trim() : null,
          false
        );
        setReportOpen(false);
        setMenuOpen(false);
        showAppDialog("檢舉已送出", "安全流程已收到檢舉，對方不會知道是誰送出的。", [
          { label: "繼續聊天" },
          {
            label: "封鎖並離開",
            kind: "destructive",
            onPress: () => {
              if (!sessionId) {
                return;
              }
              setBusyAction("block");
              void (async () => {
                try {
                  stopTyping();
                  await blockRandomUser(sessionId);
                  goWaiting(false);
                } catch (error) {
                  setNotice(friendlyError(error, "封鎖失敗，檢舉已送出。"));
                } finally {
                  setBusyAction(null);
                }
              })();
            },
          },
        ]);
      } catch (error) {
        setNotice(friendlyError(error, "目前無法送出檢舉，請稍後再試。"));
      }
    },
    [goWaiting, sessionId, stopTyping]
  );

  const handleBack = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      goWaiting(false);
    }
  }, [goWaiting, router]);

  const handleReplyQuotePress = useCallback(
    (message: RandomMessage) => {
      const targetId = message.reply_to_message_id;
      if (!targetId || !message.reply_message_id) {
        setNotice("原訊息已無法查看。");
        return;
      }
      const index = messages.findIndex((item) => item.id === targetId);
      if (index < 0) {
        setNotice("原訊息尚未載入。");
        return;
      }
      try {
        listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true });
      } catch {
        scrollToBottom();
      }
    },
    [messages, scrollToBottom]
  );

  const endedBannerText = useMemo(() => {
    if (!isEnded || !session) {
      return null;
    }
    if (session.ended_reason === "blocked") {
      return "這段對話已被封鎖。";
    }
    if (session.ended_reason === "next") {
      return session.ended_by_me ? "你已切換到下一位。" : "對方已切換到下一位。";
    }
    return session.ended_by_me ? "你已離開聊天室。" : "對方已離開聊天。";
  }, [isEnded, session]);

  const highRisk = useMemo(
    () =>
      messages.some(
        (message) => message.risk_level === "high" || message.risk_level === "critical"
      ),
    [messages]
  );

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.statusText}>開啟聊天中...</Text>
      </View>
    );
  }

  if (loadError || !session) {
    return (
      <View style={styles.centered}>
        <Text style={styles.errorText}>{loadError || "找不到這段聊天。"}</Text>
        <Pressable style={styles.primaryButton} onPress={() => goWaiting(false)}>
          <Text style={styles.primaryButtonText}>回到配對</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={[
        styles.root,
        Platform.OS === "android" && keyboardHeight
          ? { paddingBottom: keyboardHeight + 12 }
          : null,
      ]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ChristmasDecor topOffset={0} />
      <LonelyStarBackground />

      {privateEggsAllowed && easterEgg ? (
        <View pointerEvents="none" style={styles.easterEggOverlay}>
          <Text style={styles.easterEggIcon}>{EASTER_EGG_META[easterEgg].icon}</Text>
          <Text style={styles.easterEggTitle}>{EASTER_EGG_META[easterEgg].title}</Text>
        </View>
      ) : null}

      <View style={[styles.header, { paddingTop: insets.top + spacing.md }]}>
        <Pressable onPress={handleBack} hitSlop={8} style={styles.headerBack}>
          <Text style={styles.headerActionText}>返回</Text>
        </Pressable>
        <View style={styles.avatarCircle}>
          <Ionicons name={avatarOption.icon as never} size={20} color={avatarOption.fg} />
        </View>
        <View style={styles.headerIdentity}>
          <View style={styles.headerNameRow}>
            <Text numberOfLines={1} style={styles.headerTitle}>
              {partnerName}
            </Text>
            {partnerVerified ? <VerifiedBadge verified /> : null}
          </View>
          <Text style={styles.headerMeta}>
            {isActive ? "匿名即時聊天" : "聊天已結束"}
          </Text>
        </View>
        <Pressable
          style={[styles.headerAction, busyAction === "next" && styles.disabled]}
          disabled={busyAction === "next"}
          onPress={goNext}
          hitSlop={8}
        >
          <Text style={styles.headerActionText}>
            {busyAction === "next" ? "處理中..." : "下一位"}
          </Text>
        </Pressable>
        <Pressable onPress={() => setMenuOpen(true)} hitSlop={8} style={styles.menuButton}>
          <Ionicons name="ellipsis-horizontal" size={22} color={colors.text} />
        </Pressable>
      </View>

      {endedBannerText ? (
        <View style={styles.endedBanner}>
          <Text style={styles.endedBannerText}>{endedBannerText}</Text>
        </View>
      ) : null}
      {highRisk ? (
        <View style={styles.warningBanner}>
          <Text style={styles.warningBannerText}>
            這段對話含有高風險內容，請勿透露驗證碼、密碼或進行匯款。
          </Text>
        </View>
      ) : null}
      {notice ? (
        <View style={styles.noticeBanner}>
          <Text style={styles.noticeBannerText}>{notice}</Text>
          <Pressable onPress={() => setNotice(null)} hitSlop={10}>
            <Text style={styles.noticeClose}>關閉</Text>
          </Pressable>
        </View>
      ) : null}
      {showMenuTip ? (
        <View style={styles.noticeBanner}>
          <Text style={styles.noticeBannerText}>長按訊息可以回覆、編輯、收回。</Text>
          <Pressable onPress={dismissMenuTip} hitSlop={10}>
            <Text style={styles.noticeClose}>知道了</Text>
          </Pressable>
        </View>
      ) : null}
      {otherUnread.length > 0 && !otherUnreadDismissed ? (
        <View style={styles.otherUnreadBanner}>
          <Pressable
            style={styles.otherUnreadMain}
            onPress={() => {
              if (otherUnread.length === 1) {
                router.push({
                  pathname: "/random-session/[sessionId]",
                  params: { sessionId: otherUnread[0].id },
                } as never);
              } else {
                router.push("/chats" as never);
              }
            }}
          >
            <Text style={styles.otherUnreadBannerText} numberOfLines={2}>
              {otherUnread.length === 1
                ? `${otherUnread[0].partner_anonymous_display_name} 有 ${otherUnread[0].unread_count} 則新訊息，點此前往回覆`
                : `${otherUnread.map((row) => row.partner_anonymous_display_name).join("、")} 都有新訊息，點此回列表查看`}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setOtherUnreadDismissed(true)}
            hitSlop={10}
          >
            <Text style={styles.otherUnreadClose}>關閉</Text>
          </Pressable>
        </View>
      ) : null}

      <FlatList
        ref={listRef}
        style={styles.list}
        contentContainerStyle={styles.listContent}
        data={messages}
        keyExtractor={(item, index) => item.id ?? `message-${index}`}
        onScrollToIndexFailed={() => scrollToBottom()}
        scrollEventThrottle={16}
        onScrollBeginDrag={() => {
          userDraggingRef.current = true;
        }}
        onScrollEndDrag={() => {
          userDraggingRef.current = false;
        }}
        onScroll={(event) => {
          const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
          const distanceToBottom =
            contentSize.height - layoutMeasurement.height - contentOffset.y;
          if (distanceToBottom < 80) {
            // 捲回底部附近就重新黏住，之後新訊息會自動捲下去。
            stickToBottomRef.current = true;
          } else if (userDraggingRef.current) {
            // 使用者自己往上滑離開底部時才解除黏住（程式捲動不算）。
            stickToBottomRef.current = false;
          }
        }}
        onLayout={() => {
          if (stickToBottomRef.current) {
            listRef.current?.scrollToEnd({ animated: false });
          }
        }}
        onContentSizeChange={(_width, height) => {
          // 只在內容真的變高且黏底時捲，避免 layout 反覆觸發捲動抖動。
          const grew = height > lastContentHeightRef.current + 1;
          lastContentHeightRef.current = height;
          if (grew && stickToBottomRef.current) {
            listRef.current?.scrollToEnd({ animated: false });
          }
        }}
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <Text style={styles.emptyTitle}>還沒有訊息。</Text>
            <Text style={styles.emptyBody}>從一句自然的問候開始就很好。</Text>
          </View>
        }
        renderItem={({ item }) => {
          const quote = replyQuote(item);
          const isMine = item.is_mine;
          if (item.recalled_at) {
            return (
              <View style={[styles.messageRow, isMine ? styles.mineRow : styles.otherRow]}>
                <View style={[styles.bubble, isMine ? styles.mineBubble : styles.otherBubble]}>
                  <Text
                    style={[
                      styles.messageText,
                      isMine ? styles.mineText : styles.otherText,
                      styles.recalledText,
                    ]}
                  >
                    此訊息已收回
                  </Text>
                </View>
              </View>
            );
          }
          return (
            <View style={[styles.messageRow, isMine ? styles.mineRow : styles.otherRow]}>
              {!isMine ? (
                <Pressable onPress={() => startReply(item)} onLongPress={() => startReply(item)} style={styles.replyInlineButton}>
                  <Ionicons name="return-down-back" size={16} color={colors.textSoft} />
                </Pressable>
              ) : null}
              <Pressable
                onLongPress={() => openMessageMenu(item)}
                onPress={() => {
                  if (item.message_type === "image") {
                    if (item.media_path) setViewerPath(item.media_path);
                    return;
                  }
                  const match = (item.content || "").match(/https?:\/\/\S+|www\.\S+/i);
                  if (match) {
                    const url = match[0].startsWith("www.") ? `https://${match[0]}` : match[0];
                    void Linking.openURL(url);
                  }
                }}
                delayLongPress={350}
                style={
                  item.message_type === "image"
                    ? styles.imageBubble
                    : [styles.bubble, isMine ? styles.mineBubble : styles.otherBubble]
                }
              >
                {quote ? (
                  <Pressable
                    style={[styles.quote, isMine ? styles.mineQuote : styles.otherQuote]}
                    onPress={() => handleReplyQuotePress(item)}
                  >
                    <Text
                      numberOfLines={2}
                      style={[styles.quoteText, isMine ? styles.mineQuoteText : styles.otherQuoteText]}
                    >
                      {quote}
                    </Text>
                  </Pressable>
                ) : null}
                {item.message_type === "image" && item.media_path ? (
                  <RandomChatImage
                    path={item.media_path}
                    width={item.media_width}
                    height={item.media_height}
                  />
                ) : (
                  <Text style={[styles.messageText, isMine ? styles.mineText : styles.otherText]}>
                    {messageText(item)}
                  </Text>
                )}
                <Text style={[styles.timeText, isMine ? styles.mineTime : styles.otherTime]}>
                  {formatMessageTime(item.created_at)}
                </Text>
              </Pressable>
              {isMine ? (
                <Pressable onPress={() => startReply(item)} onLongPress={() => startReply(item)} style={styles.replyInlineButton}>
                  <Ionicons name="return-up-forward" size={16} color={colors.textSoft} />
                </Pressable>
              ) : null}
            </View>
          );
        }}
      />

      <View style={styles.typingBar}>
        <Text style={styles.typingText}>
          {partnerTyping ? `${partnerName} 正在輸入…` : " "}
        </Text>
      </View>

      {replyTarget ? (
        <View style={styles.replyBar}>
          <View style={styles.replyBarBody}>
            <Text style={styles.replyBarLabel}>回覆 {replyTarget.is_mine ? "自己" : partnerName}</Text>
            <Text numberOfLines={2} style={styles.replyBarText}>
              {replyTarget.message_type === "image" ? "照片" : replyTarget.content || ""}
            </Text>
          </View>
          <Pressable onPress={clearReply} hitSlop={10}>
            <Ionicons name="close" size={20} color={colors.textSoft} />
          </Pressable>
        </View>
      ) : null}

      {pendingImage ? (
        <View style={styles.pendingImageBar}>
          <Image
            source={{ uri: pendingImage.uri }}
            style={styles.pendingImagePreview}
            resizeMode="cover"
          />
          <Pressable
            style={[styles.primaryButtonSmall, (mediaUploading || sending) && styles.disabled]}
            disabled={mediaUploading || sending}
            onPress={() => void sendImage()}
          >
            <Text style={styles.primaryButtonSmallText}>
              {mediaUploading ? "上傳中..." : "傳送照片"}
            </Text>
          </Pressable>
          <Pressable onPress={() => setPendingImage(null)} disabled={mediaUploading} hitSlop={10}>
            <Text style={styles.cancelText}>取消</Text>
          </Pressable>
        </View>
      ) : null}

      {icebreakerOpen ? (
        <View style={styles.icebreakerPanel}>
          <View style={styles.icebreakerChips}>
            <Pressable
              style={[styles.icebreakerChip, icebreakerCategory === "random" && styles.icebreakerChipActive]}
              onPress={() => drawIcebreaker("random")}
            >
              <Text style={styles.icebreakerChipText}>⭐ 隨便來一顆星</Text>
            </Pressable>
            {ICEBREAKER_CATEGORIES.map((category) => (
              <Pressable
                key={category.id}
                style={[styles.icebreakerChip, icebreakerCategory === category.id && styles.icebreakerChipActive]}
                onPress={() => drawIcebreaker(category.id)}
              >
                <Text style={styles.icebreakerChipText}>{category.label}</Text>
              </Pressable>
            ))}
          </View>
          {icebreakerQuestion ? (
            <Text style={styles.icebreakerQuestion}>{icebreakerQuestion}</Text>
          ) : null}
          <View style={styles.icebreakerActions}>
            <Pressable
              style={styles.icebreakerActionButton}
              onPress={() => drawIcebreaker(icebreakerCategory)}
              disabled={!isActive || sending}
            >
              <Text style={styles.icebreakerActionText}>換一顆</Text>
            </Pressable>
            <Pressable
              style={[styles.icebreakerActionButton, styles.icebreakerSendButton]}
              onPress={() => void sendIcebreaker()}
              disabled={!isActive || sending || !icebreakerQuestion}
            >
              <Text style={styles.icebreakerSendText}>傳送這題</Text>
            </Pressable>
            <Pressable style={styles.icebreakerActionButton} onPress={() => setIcebreakerOpen(false)}>
              <Text style={styles.icebreakerActionText}>關閉</Text>
            </Pressable>
          </View>
          <Text style={styles.icebreakerHint}>傳出去後對方也看得到，兩個人一起回答。</Text>
        </View>
      ) : null}
      <View style={[styles.composer, { paddingBottom: spacing.xl + insets.bottom }]}>
        <Pressable
          onPress={openIcebreaker}
          disabled={!isActive || sending}
          style={styles.starButton}
          hitSlop={6}
        >
          <Text style={styles.starButtonText}>⭐</Text>
        </Pressable>
        <Pressable
          onPress={() => void pickImage()}
          disabled={!isActive || mediaUploading || sending}
          style={styles.photoButton}
          hitSlop={6}
        >
          <Ionicons
            name="image-outline"
            size={24}
            color={isActive ? colors.text : colors.textSoft}
          />
        </Pressable>
        <TextInput
          style={styles.input}
          value={draft}
          onChangeText={handleDraftChange}
          editable={isActive && !sending}
          placeholder={isActive ? "輸入訊息…" : "聊天已結束"}
          placeholderTextColor={colors.textSoft}
          multiline
          maxLength={MAX_DRAFT_LENGTH}
        />
        <Pressable
          style={[
            styles.sendButton,
            (!isActive || sending || !draft.trim() || mediaUploading || pendingImage) &&
              styles.disabled,
          ]}
          disabled={!isActive || sending || !draft.trim() || mediaUploading || Boolean(pendingImage)}
          onPress={() => void sendText()}
        >
          <Text style={styles.sendButtonText}>{sending ? "送出中" : "送出"}</Text>
        </Pressable>
      </View>

      <Modal
        visible={menuOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setMenuOpen(false)}
      >
        <Pressable style={styles.menuBackdrop} onPress={() => setMenuOpen(false)}>
          <View style={styles.menuCard}>
            <Text style={styles.menuTitle}>聊天室選單</Text>
            <Pressable
              style={styles.menuItem}
              onPress={() => void toggleAnonymousContact()}
              disabled={busyAction === "contact" || contactState?.status === "active" || Boolean(contactState?.my_approved && !contactState.partner_approved)}
            >
              <Text style={styles.menuItemText}>
                {contactState?.status === "active"
                  ? "已保留聯絡"
                  : contactState?.partner_approved && !contactState.my_approved
                    ? "接受匿名聯絡"
                    : contactState?.my_approved
                      ? "等待對方同意"
                      : "保留匿名聯絡"}
              </Text>
            </Pressable>
            <Pressable
              style={styles.menuItem}
              onPress={() => {
                setMenuOpen(false);
                goNext();
              }}
              disabled={busyAction !== null}
            >
              <Ionicons name="arrow-forward-circle-outline" size={20} color={colors.text} />
              <Text style={styles.menuItemText}>下一位</Text>
            </Pressable>
            <Pressable
              style={styles.menuItem}
              onPress={() => void showSessionRecoveryCode()}
              disabled={busyAction !== null}
            >
              <Ionicons name="key-outline" size={20} color={colors.text} />
              <Text style={styles.menuItemText}>本聊天室恢復碼</Text>
            </Pressable>
            <Pressable
              style={styles.menuItem}
              onPress={() => {
                setMenuOpen(false);
                leaveChat();
              }}
              disabled={busyAction !== null}
            >
              <Ionicons name="exit-outline" size={20} color={colors.warning} />
              <Text style={[styles.menuItemText, { color: colors.warning }]}>離開聊天室</Text>
            </Pressable>
            <Pressable
              style={styles.menuItem}
              onPress={() => {
                setMenuOpen(false);
                doBlock();
              }}
              disabled={busyAction !== null}
            >
              <Ionicons name="ban-outline" size={20} color={colors.error} />
              <Text style={[styles.menuItemText, { color: colors.error }]}>封鎖對方</Text>
            </Pressable>
            <Pressable
              style={styles.menuItem}
              onPress={() => {
                setMenuOpen(false);
                setReportOpen(true);
              }}
              disabled={busyAction !== null}
            >
              <Ionicons name="flag-outline" size={20} color={colors.error} />
              <Text style={[styles.menuItemText, { color: colors.error }]}>檢舉</Text>
            </Pressable>
            <Pressable style={[styles.menuItem, styles.menuCancel]} onPress={() => setMenuOpen(false)}>
              <Text style={styles.menuCancelText}>取消</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      <Modal
        visible={messageMenu !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setMessageMenu(null)}
      >
        <Pressable style={styles.menuBackdrop} onPress={() => setMessageMenu(null)}>
          <View style={styles.menuCard}>
            <Text style={styles.menuTitle}>訊息</Text>
            <Pressable
              style={styles.menuItem}
              onPress={() => {
                if (messageMenu) {
                  const target = messageMenu;
                  setMessageMenu(null);
                  startReply(target);
                }
              }}
            >
              <Ionicons name="return-down-back-outline" size={20} color={colors.text} />
              <Text style={styles.menuItemText}>回覆</Text>
            </Pressable>
            {messageMenu?.is_mine && messageMenu.message_type === "text" ? (
              <Pressable
                style={styles.menuItem}
                onPress={() => {
                  if (messageMenu) openEditMessage(messageMenu);
                }}
              >
                <Ionicons name="create-outline" size={20} color={colors.text} />
                <Text style={styles.menuItemText}>編輯</Text>
              </Pressable>
            ) : null}
            {messageMenu?.is_mine ? (
              <Pressable
                style={styles.menuItem}
                onPress={() => {
                  if (messageMenu) handleRecallMessage(messageMenu);
                }}
              >
                <Ionicons name="arrow-undo-outline" size={20} color={colors.error} />
                <Text style={[styles.menuItemText, { color: colors.error }]}>收回</Text>
              </Pressable>
            ) : null}
            <Pressable style={[styles.menuItem, styles.menuCancel]} onPress={() => setMessageMenu(null)}>
              <Text style={styles.menuCancelText}>取消</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      <Modal
        visible={editTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setEditTarget(null)}
      >
        <View style={styles.editBackdrop}>
          <View style={styles.editCard}>
            <Text style={styles.menuTitle}>編輯訊息</Text>
            <TextInput
              style={styles.editInput}
              value={editDraft}
              onChangeText={setEditDraft}
              multiline
              autoFocus
              placeholder="輸入訊息"
              placeholderTextColor={colors.textSoft}
            />
            <Pressable
              style={styles.menuItem}
              disabled={messageActionBusy}
              onPress={() => void handleSaveEdit()}
            >
              <Ionicons name="checkmark-outline" size={20} color={colors.text} />
              <Text style={styles.menuItemText}>儲存</Text>
            </Pressable>
            <Pressable
              style={[styles.menuItem, styles.menuCancel]}
              disabled={messageActionBusy}
              onPress={() => setEditTarget(null)}
            >
              <Text style={styles.menuCancelText}>取消</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal
        visible={sessionRecoveryCode !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setSessionRecoveryCode(null)}
      >
        <Pressable style={styles.menuBackdrop} onPress={() => setSessionRecoveryCode(null)}>
          <View style={styles.menuCard}>
            <Text style={styles.menuTitle}>本聊天室恢復碼</Text>
            <Text selectable style={styles.recoveryCodeText}>
              {sessionRecoveryCode}
            </Text>
            <Text style={styles.recoveryCodeNote}>
              如果之後進不來這個聊天室，把這組 8 碼傳給管理員，就能幫你接回。請自己保存好，不要傳給不認識的人。
            </Text>
            <Pressable
              style={styles.menuItem}
              onPress={() => {
                if (sessionRecoveryCode) void Clipboard.setStringAsync(sessionRecoveryCode);
              }}
            >
              <Ionicons name="copy-outline" size={20} color={colors.text} />
              <Text style={styles.menuItemText}>複製恢復碼</Text>
            </Pressable>
            <Pressable style={[styles.menuItem, styles.menuCancel]} onPress={() => setSessionRecoveryCode(null)}>
              <Text style={styles.menuCancelText}>關閉</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      <RandomReportModal
        visible={reportOpen}
        partnerName={partnerName}
        submitting={busyAction === "report"}
        onClose={() => setReportOpen(false)}
        onSubmit={submitReport}
      />
      <Modal
        visible={appDialog !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setAppDialog(null)}
      >
        <View style={styles.dialogBackdrop}>
          <View style={styles.dialogCard}>
            <Text style={styles.dialogTitle}>{appDialog?.title}</Text>
            {appDialog?.body ? (
              <Text style={styles.dialogBody}>{appDialog.body}</Text>
            ) : null}
            <View style={styles.dialogButtons}>
              {(appDialog?.buttons ?? []).map((btn) => (
                <Pressable
                  key={btn.label}
                  style={[
                    styles.dialogButton,
                    btn.kind === "primary" ? styles.dialogButtonPrimary : null,
                    btn.kind === "destructive" ? styles.dialogButtonDestructive : null,
                  ]}
                  onPress={() => {
                    setAppDialog(null);
                    btn.onPress?.();
                  }}
                >
                  <Text
                    style={[
                      styles.dialogButtonText,
                      btn.kind === "cancel" ? styles.dialogButtonCancelText : null,
                    ]}
                  >
                    {btn.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        </View>
      </Modal>

      <ChatImageViewer path={viewerPath} onClose={() => setViewerPath(null)} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.background,
    padding: spacing.xl,
  },
  statusText: {
    marginTop: spacing.md,
    color: colors.textMuted,
    ...typography.body,
  },
  errorText: {
    color: colors.error,
    textAlign: "center",
    ...typography.body,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: "rgba(22, 14, 28, 0.96)",
  },
  headerBack: {
    paddingVertical: spacing.xs,
  },
  headerAction: {
    paddingVertical: spacing.xs,
  },
  headerActionText: {
    color: colors.primary,
    ...typography.bodyStrong,
  },
  avatarCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surfaceSecondary,
  },
  headerIdentity: {
    flex: 1,
    gap: 2,
  },
  headerNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  headerTitle: {
    flexShrink: 1,
    color: colors.text,
    ...typography.bodyStrong,
  },
  headerMeta: {
    color: colors.textSoft,
    ...typography.caption,
  },
  menuButton: {
    padding: spacing.xs,
  },
  disabled: {
    opacity: 0.5,
  },
  endedBanner: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: colors.warningSurface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  endedBannerText: {
    color: colors.warning,
    ...typography.caption,
  },
  warningBanner: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    borderRadius: radii.sm,
    backgroundColor: colors.errorSurface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  warningBannerText: {
    color: colors.error,
    ...typography.caption,
  },
  noticeBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    borderRadius: radii.sm,
    backgroundColor: colors.infoSurface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  noticeBannerText: {
    flex: 1,
    color: colors.info,
    ...typography.caption,
  },
  noticeClose: {
    marginLeft: spacing.md,
    color: colors.info,
    ...typography.caption,
    fontWeight: "700",
  },
  otherUnreadBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    borderRadius: radii.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.primary,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.md,
  },
  otherUnreadMain: {
    flex: 1,
  },
  otherUnreadBannerText: {
    color: colors.text,
    ...typography.caption,
    fontWeight: "600",
  },
  otherUnreadClose: {
    color: colors.textSoft,
    ...typography.caption,
    fontWeight: "700",
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
    gap: spacing.sm,
  },
  emptyWrap: {
    alignItems: "center",
    marginTop: 48,
    paddingHorizontal: spacing.xl,
  },
  emptyTitle: {
    color: colors.text,
    ...typography.cardTitle,
  },
  emptyBody: {
    marginTop: spacing.sm,
    color: colors.textMuted,
    textAlign: "center",
    ...typography.body,
  },
  messageRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: spacing.xs,
  },
  mineRow: {
    justifyContent: "flex-end",
  },
  otherRow: {
    justifyContent: "flex-start",
  },
  replyInlineButton: {
    padding: spacing.xs,
  },
  bubble: {
    // 大螢幕橫向時避免氣泡拉太寬；直向手機氣泡寬本來就小於 560，不影響。
    // 但光靠 maxWidth 不夠：React Native 預設 flexShrink 為 0，長訊息
    // （特別是帶回覆引用的氣泡）量測出來的寬度會超過手機一列的寬度，
    // 氣泡就不會縮、直接衝出 FlatList 的左右 padding，貼到螢幕邊邊、
    // 把外面的回覆按鈕也推出去切掉（截圖裡左右兩邊都是這樣）。
    // 加 flexShrink 讓氣泡在列寬內縮小換行，邊距才會留得住。
    maxWidth: 560,
    flexShrink: 1,
    borderRadius: 20,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  // 照片訊息不包文字氣泡：不要背景、不要邊框、不要內距，照片本身
  // 帶圓角就好，不然照片外面會再多一圈紫色／深色框（截圖裡就是這樣）。
  // 時間字還留在容器下面，顏色沿用原本的 mineTime / otherTime。
  imageBubble: {
    flexShrink: 1,
    backgroundColor: "transparent",
    borderWidth: 0,
    paddingHorizontal: 0,
    paddingVertical: 0,
  },
  mineBubble: {
    backgroundColor: "#7A4964",
    borderWidth: 1,
    borderColor: "rgba(255, 154, 136, 0.45)",
    borderBottomRightRadius: 8,
  },
  otherBubble: {
    backgroundColor: "rgba(26, 25, 35, 0.96)",
    borderWidth: 1,
    borderColor: colors.border,
    borderBottomLeftRadius: 8,
  },
  quote: {
    marginBottom: spacing.sm,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderLeftWidth: 3,
  },
  mineQuote: {
    backgroundColor: "rgba(255,255,255,0.10)",
    borderLeftColor: "#FFD9C4",
  },
  otherQuote: {
    backgroundColor: colors.backgroundMuted,
    borderLeftColor: colors.primary,
  },
  quoteText: {
    ...typography.caption,
  },
  mineQuoteText: {
    color: "#F8DCCC",
  },
  otherQuoteText: {
    color: colors.textMuted,
  },
  messageText: {
    ...typography.body,
  },
  mineText: {
    color: colors.primaryText,
  },
  otherText: {
    color: colors.text,
  },
  timeText: {
    marginTop: spacing.xs,
    alignSelf: "flex-end",
    ...typography.meta,
  },
  mineTime: {
    color: "#F8DCCC",
  },
  otherTime: {
    color: colors.textSoft,
  },
  typingBar: {
    height: 22,
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  typingText: {
    color: colors.textSoft,
    ...typography.caption,
  },
  replyBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  replyBarBody: {
    flex: 1,
  },
  replyBarLabel: {
    color: colors.primary,
    ...typography.meta,
    fontWeight: "700",
  },
  replyBarText: {
    marginTop: 2,
    color: colors.textMuted,
    ...typography.caption,
  },
  pendingImageBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  pendingImagePreview: {
    width: 52,
    height: 52,
    borderRadius: radii.sm,
    backgroundColor: colors.backgroundMuted,
  },
  primaryButtonSmall: {
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  primaryButtonSmallText: {
    color: colors.primaryText,
    ...typography.bodyStrong,
  },
  cancelText: {
    color: colors.textSoft,
    ...typography.bodyStrong,
  },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xl,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: "rgba(22, 18, 30, 0.98)",
  },
  photoButton: {
    paddingBottom: spacing.sm,
  },
  starButton: {
    paddingBottom: spacing.sm,
  },
  starButtonText: {
    fontSize: 24,
    lineHeight: 28,
  },
  icebreakerPanel: {
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: "rgba(22, 18, 30, 0.98)",
  },
  icebreakerChips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  icebreakerChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
  },
  icebreakerChipActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primary,
  },
  icebreakerChipText: {
    color: colors.text,
    ...typography.body,
  },
  icebreakerQuestion: {
    color: colors.text,
    fontSize: 16,
    fontWeight: "600",
    lineHeight: 24,
  },
  icebreakerActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  icebreakerActionButton: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  icebreakerActionText: {
    color: colors.text,
    ...typography.body,
  },
  icebreakerSendButton: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  icebreakerSendText: {
    color: colors.primaryText,
    ...typography.bodyStrong,
  },
  icebreakerHint: {
    color: colors.textMuted,
    fontSize: 12,
  },
  input: {
    flex: 1,
    minHeight: 46,
    maxHeight: 120,
    borderRadius: radii.md,
    backgroundColor: colors.backgroundMuted,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    color: colors.text,
    ...typography.body,
  },
  sendButton: {
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  sendButtonText: {
    color: colors.primaryText,
    ...typography.bodyStrong,
  },
  primaryButton: {
    marginTop: spacing.lg,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    alignItems: "center",
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
  },
  primaryButtonText: {
    color: colors.primaryText,
    ...typography.bodyStrong,
  },
  menuBackdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: "flex-end",
  },
  menuCard: {
    backgroundColor: colors.surfaceElevated,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  menuTitle: {
    color: colors.textSoft,
    textAlign: "center",
    ...typography.eyebrow,
    marginBottom: spacing.md,
  },
  recoveryCodeText: {
    color: colors.text,
    fontSize: 26,
    fontWeight: "800",
    letterSpacing: 2,
    textAlign: "center",
    marginBottom: spacing.md,
  },
  recoveryCodeNote: {
    color: colors.textMuted,
    ...typography.body,
    marginBottom: spacing.md,
  },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    borderRadius: radii.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: colors.surfaceSecondary,
    marginTop: spacing.sm,
  },
  menuItemText: {
    color: colors.text,
    ...typography.bodyStrong,
  },
  menuCancel: {
    backgroundColor: colors.surfaceStrong,
    justifyContent: "center",
  },
  menuCancelText: {
    color: colors.textMuted,
    textAlign: "center",
    ...typography.bodyStrong,
  },
  recalledText: {
    fontStyle: "italic",
    opacity: 0.7,
    paddingRight: 4,
  },
  dialogBackdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  dialogCard: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.lg,
  },
  dialogTitle: {
    color: colors.text,
    ...typography.title,
  },
  dialogBody: {
    color: colors.textMuted,
    ...typography.body,
    marginTop: spacing.sm,
  },
  dialogButtons: {
    flexDirection: "row",
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
  dialogButton: {
    flex: 1,
    minHeight: 46,
    borderRadius: radii.md,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surfaceStrong,
    paddingHorizontal: spacing.sm,
  },
  dialogButtonPrimary: {
    backgroundColor: colors.primary,
  },
  dialogButtonDestructive: {
    backgroundColor: colors.error,
  },
  dialogButtonText: {
    color: colors.text,
    ...typography.bodyStrong,
  },
  dialogButtonCancelText: {
    color: colors.textMuted,
  },
  easterEggOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 30,
  },
  easterEggIcon: {
    // Explicit light color: the old icon had no color, so the goodnight
    // symbols rendered black on the dark chat background and looked
    // like they never fired, while the penguin emoji (with its own
    // colors) still showed. Emoji icons are unaffected by text color.
    color: colors.text,
    fontSize: 72,
  },
  easterEggTitle: {
    marginTop: spacing.md,
    color: colors.text,
    fontSize: 20,
    fontWeight: "700",
  },
  editBackdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  editCard: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  editInput: {
    minHeight: 88,
    maxHeight: 160,
    borderRadius: radii.md,
    backgroundColor: colors.backgroundMuted,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    color: colors.text,
    textAlignVertical: "top",
    ...typography.body,
    marginBottom: spacing.md,
  },
});
