-- 本檔為完整版（含三個測試身分），取代 20261228230000，站長只需跑這一支。
-- 聊滿一天前擋換社交 App（2026-12-28 站長交辦，防詐騙太快把人帶走）
--
-- 先只對站長自己的三個身分「孤星企鵝」「摸雪流星」「摘茶葡萄」啟用測試（2026-12-28 交辦），
-- 測好說全開再拿掉觸發器裡的白名單條件。前端 lib/contact-safety.ts
-- 有同一份名單，兩邊要一起改。
-- 規則：同一聊天室（random_chat_sessions.created_at）未滿 24 小時前，
-- 文字訊息含 LINE/IG/Telegram/WhatsApp/微信 等交換聯絡方式意圖，
-- 送出與編輯都擋下；聊滿 24 小時放行。
-- 只擋交換意圖，單純聊到 IG 作品、LINE 貼圖、一般 @ 提及不擋。
-- 前端 lib/contact-safety.ts 有同一套規則先擋並顯示白話提示，
-- 後端在資料表層用觸發器攔截（同禁詞過濾的做法，涵蓋所有送訊路徑，
-- 不動 send_random_message 函式本體）。命中時 RAISE EXCEPTION
-- 'Social exchange too early.'，client 顯示「聊滿一天再換聯絡方式…」。
--
-- 回滾：
--   DROP TRIGGER IF EXISTS trg_social_exchange_guard_insert ON public.random_chat_messages;
--   DROP TRIGGER IF EXISTS trg_social_exchange_guard_update ON public.random_chat_messages;
--   DROP FUNCTION IF EXISTS public.enforce_social_exchange_guard();
--   DROP FUNCTION IF EXISTS public.message_contains_social_exchange(TEXT);

CREATE OR REPLACE FUNCTION public.message_contains_social_exchange(p_content TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  normalized TEXT;
  platform TEXT := '(line|賴|ig|instagram|telegram|tg|whatsapp|微信|wechat|discord)';
BEGIN
  IF p_content IS NULL THEN
    RETURN FALSE;
  END IF;

  normalized := lower(regexp_replace(p_content, '\s+', ' ', 'g'));

  RETURN
    normalized ~ '(line\.me|lin\.ee|instagram\.com|t\.me|telegram\.me|wa\.me|api\.whatsapp\.com|weixin\.qq\.com)'
    OR normalized ~ '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}'
    OR normalized ~ '(\+886[-\s]?9[0-9]{2}[-\s]?[0-9]{3}[-\s]?[0-9]{3}|09[0-9]{2}[-\s]?[0-9]{3}[-\s]?[0-9]{3}|09[-\s][0-9]{4}[-\s][0-9]{4})'
    OR normalized ~ ('(加|換|改用|互加|交換|私訊|私我|密我|傳給我|給我|給妳|給你)[^。！？!?\n]{0,6}' || platform)
    OR normalized ~ (platform || '\s*(聊|聯絡|傳訊息|私訊)')
    OR normalized ~ ('(我的|我)\s*' || platform || '\s*(是|id|帳號|號|account)\s*[:：]?\s*@?[a-z0-9._-]{2,}')
    OR normalized ~ (platform || '\s*(id|帳號|號|account)\s*(是)?\s*[:：]?\s*@?[a-z0-9._-]{3,}')
    OR normalized ~ (platform || '\s*[:：]\s*@?[a-z0-9._-]{3,}')
    OR normalized ~ (platform || '[^a-z0-9@]{0,8}@[a-z0-9._]{3,}')
    OR normalized ~ '@[a-z0-9._]{3,}[^a-z0-9@]{0,8}(ig|instagram|telegram|tg|line|賴)'
    OR normalized ~ 'whatsapp[^0-9]{0,8}\+?[0-9][0-9\s-]{7,}[0-9]';
END;
$$;

REVOKE ALL ON FUNCTION public.message_contains_social_exchange(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_contains_social_exchange(TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_social_exchange_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  session_created_at TIMESTAMPTZ;
BEGIN
  IF NEW.message_type = 'text' AND NEW.content IS NOT NULL
     AND public.message_contains_social_exchange(NEW.content)
     -- 白名單：先只擋站長自己的身分測試，全開時拿掉這段 EXISTS
     AND EXISTS (
       SELECT 1 FROM public.profiles
       WHERE id = NEW.sender_id
         AND btrim(anonymous_display_name) IN ('孤星企鵝', '摸雪流星', '摘茶葡萄')
     ) THEN
    SELECT created_at INTO session_created_at
    FROM public.random_chat_sessions
    WHERE id = NEW.session_id;

    IF session_created_at IS NOT NULL
       AND session_created_at > now() - INTERVAL '24 hours' THEN
      RAISE EXCEPTION 'Social exchange too early.';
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
