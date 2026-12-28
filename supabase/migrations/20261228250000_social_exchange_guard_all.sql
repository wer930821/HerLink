-- 聊滿一天前擋換社交 App：全開（2026-12-28 站長交辦「全開吧」）
-- 移除白名單（孤星企鵝/摸雪流星/摘茶葡萄），所有使用者都適用。
-- 其餘不變：24 小時窗從 matched_at（這一輪配對開始，20261228241000）算，
-- 單則（含簡字/英文/拆字，20261228243000）＋跨訊息分開打串接都擋，
-- 送出與編輯都擋。前端 lib/contact-safety.ts 同步全開。
--
-- 回滾：重跑 20261228241000 的 enforce_social_exchange_guard()
-- （白名單版）即可恢復只擋三個測試身分。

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
  IF NEW.message_type = 'text' AND NEW.content IS NOT NULL THEN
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
