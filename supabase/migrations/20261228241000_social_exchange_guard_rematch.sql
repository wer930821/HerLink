-- 重新配到也要再聊滿一天（2026-12-28 站長核准）
-- 接續 20261228233000（白名單三身分）＋ 20261228235000（分開打防堵）。
--
-- 問題：guard 原本用 random_chat_sessions.created_at 算 24 小時。
-- 同一對人的 session 會被沿用（unique pair；聯絡人恢復聊天走
-- resume RPC 把 ended 改回 active，created_at 不變），
-- 幾個月後重新配到／恢復，一開始就能換聯絡方式。
--
-- 做法：新增 matched_at = 「這一輪配對開始時間」。
-- session 的建立／重啟路徑很多（隨機配對 insert、聯絡人 resume
-- update、身分恢復等），逐支改 RPC 容易漏，改用觸發器統一蓋章：
--   INSERT 且 status='active'          -> matched_at = created_at（或 now）
--   UPDATE status 由非 active 變 active -> matched_at = now()
-- 其他一般 update（ended、icebreaker、身分欄位修正等）不重蓋。
-- 聯絡人恢復聊天（ended->active）也會重蓋，等於恢復後也要再聊滿
-- 一天才能換聯絡方式，與「重新配到」同一規則。
-- 既有資料 backfill matched_at = created_at：目前進行中的舊聊天室
-- 不受影響（早就超過一天的照樣放行），下次重啟才開始新的一天。
--
-- guard 觸發器改用 coalesce(matched_at, created_at) 算 24 小時窗。
-- 前端送訊前直查 random_chat_sessions.matched_at（參與者 RLS 可讀），
-- 查不到（migration 未跑）退回 created_at，後端仍是權威。
--
-- 回滾：
--   DROP TRIGGER IF EXISTS trg_stamp_session_matched_at ON public.random_chat_sessions;
--   DROP FUNCTION IF EXISTS public.stamp_session_matched_at();
--   ALTER TABLE public.random_chat_sessions DROP COLUMN IF EXISTS matched_at;
--   並重跑 20261228235000 還原 guard 觸發器（改回 created_at）。

ALTER TABLE public.random_chat_sessions
  ADD COLUMN IF NOT EXISTS matched_at TIMESTAMPTZ;

UPDATE public.random_chat_sessions
SET matched_at = created_at
WHERE matched_at IS NULL;

CREATE OR REPLACE FUNCTION public.stamp_session_matched_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'active' AND NEW.matched_at IS NULL THEN
      NEW.matched_at := COALESCE(NEW.created_at, timezone('utc', now()));
    END IF;
  ELSIF OLD.status IS DISTINCT FROM 'active' AND NEW.status = 'active' THEN
    NEW.matched_at := timezone('utc', now());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stamp_session_matched_at ON public.random_chat_sessions;
CREATE TRIGGER trg_stamp_session_matched_at
BEFORE INSERT OR UPDATE OF status ON public.random_chat_sessions
FOR EACH ROW EXECUTE FUNCTION public.stamp_session_matched_at();

-- guard：24 小時窗改從這一輪配對開始（matched_at）算
CREATE OR REPLACE FUNCTION public.enforce_social_exchange_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  guard_started_at TIMESTAMPTZ;
  recent_concat TEXT;
BEGIN
  IF NEW.message_type = 'text' AND NEW.content IS NOT NULL
     -- 白名單：先只擋站長自己的身分測試，全開時拿掉這段 EXISTS
     AND EXISTS (
       SELECT 1 FROM public.profiles
       WHERE id = NEW.sender_id
         AND btrim(anonymous_display_name) IN ('孤星企鵝', '摸雪流星', '摘茶葡萄')
     ) THEN
    SELECT COALESCE(matched_at, created_at) INTO guard_started_at
    FROM public.random_chat_sessions
    WHERE id = NEW.session_id;

    IF guard_started_at IS NOT NULL
       AND guard_started_at > now() - INTERVAL '24 hours' THEN
      IF public.message_contains_social_exchange(NEW.content) THEN
        RAISE EXCEPTION 'Social exchange too early.';
      END IF;

      SELECT string_agg(content, '' ORDER BY created_at, id)
        INTO recent_concat
      FROM (
        SELECT content, created_at, id
        FROM public.random_chat_messages
        WHERE session_id = NEW.session_id
          AND sender_id = NEW.sender_id
          AND message_type = 'text'
          AND id <> NEW.id
          AND created_at > now() - INTERVAL '10 minutes'
        ORDER BY created_at DESC, id DESC
        LIMIT 5
      ) AS recent;

      IF recent_concat IS NOT NULL
         AND public.message_contains_split_social_exchange(recent_concat || NEW.content) THEN
        RAISE EXCEPTION 'Social exchange too early.';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_social_exchange_guard_insert ON public.random_chat_messages;
CREATE TRIGGER trg_social_exchange_guard_insert
BEFORE INSERT ON public.random_chat_messages
FOR EACH ROW EXECUTE FUNCTION public.enforce_social_exchange_guard();

DROP TRIGGER IF EXISTS trg_social_exchange_guard_update ON public.random_chat_messages;
CREATE TRIGGER trg_social_exchange_guard_update
BEFORE UPDATE OF content ON public.random_chat_messages
FOR EACH ROW EXECUTE FUNCTION public.enforce_social_exchange_guard();
