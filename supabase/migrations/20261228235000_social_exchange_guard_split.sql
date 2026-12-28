-- 分開打防堵（2026-12-28 站長指出：分開打很難禁）
-- 接續 20261228233000（白名單三身分、聊天未滿 24 小時擋換社交 App）。
-- 新增兩層：
--   1. 單則拆字：先去掉空白與分隔符號（加 我 賴 / 加.我.賴），
--      再用「緊鄰」嚴格規則判（動詞直接接平台字）。
--   2. 跨訊息分開打：觸發器串接同一人在同一聊天室最近 10 分鐘內
--      最多 5 則文字訊息 + 新訊息，用同一套嚴格規則判。
-- 嚴格規則刻意不含寬鬆的「動詞…6 字內…平台」，
-- 避免「加油」+「我在IG看作品」這類正常句子串接被誤擋。
-- 前端 lib/contact-safety.ts 的 containsSplitSocialExchangeIntent 同規則。
--
-- 回滾：重跑 20261228233000 即可還原函式與觸發器；
--   DROP FUNCTION IF EXISTS public.message_contains_split_social_exchange(TEXT);

CREATE OR REPLACE FUNCTION public.message_contains_split_social_exchange(p_content TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  normalized TEXT;
  compact TEXT;
  platform TEXT := '(line|賴|ig|instagram|telegram|tg|whatsapp|微信|wechat|discord)';
BEGIN
  IF p_content IS NULL THEN
    RETURN FALSE;
  END IF;

  normalized := lower(regexp_replace(p_content, '\s+', ' ', 'g'));
  compact := regexp_replace(normalized, '[\s\.·・,，。、\-_~*|/\\]+', '', 'g');

  RETURN
    compact ~ '(lineme|linee|instagramcom|telegramme|wame|weixinqqcom)'
    OR normalized ~ '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}'
    OR compact ~ '[a-z0-9._%+-]+@[a-z0-9]+(com|tw|net|org|io)([^a-z0-9]|$)'
    OR compact ~ '(^|[^0-9])(\+8869[0-9]{8}|09[0-9]{8})([^0-9]|$)'
    OR compact ~ ('(加|換|改用|互加|交換|私訊|私我|密我|傳給我|給我|給妳|給你)(我|妳|你)?(的)?' || platform)
    OR compact ~ (platform || '(聊|聯絡|傳訊息|私訊)')
    OR compact ~ ('(我的|我)?' || platform || '(是|id|帳號|號|account)[:：]?@?[a-z0-9]{2,}')
    OR compact ~ (platform || '[:：]@?[a-z0-9]{3,}')
    OR compact ~ (platform || '@[a-z0-9]{3,}')
    OR compact ~ '@[a-z0-9]{3,}(ig|instagram|telegram|tg|line|賴)';
END;
$$;

REVOKE ALL ON FUNCTION public.message_contains_split_social_exchange(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_contains_split_social_exchange(TEXT) TO service_role;

-- 單則判斷 = 原寬鬆規則 OR 拆字嚴格規則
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
    public.message_contains_split_social_exchange(p_content)
    OR normalized ~ '(line\.me|lin\.ee|instagram\.com|t\.me|telegram\.me|wa\.me|api\.whatsapp\.com|weixin\.qq\.com)'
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
  recent_concat TEXT;
BEGIN
  IF NEW.message_type = 'text' AND NEW.content IS NOT NULL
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
      -- 單則（含拆字）
      IF public.message_contains_social_exchange(NEW.content) THEN
        RAISE EXCEPTION 'Social exchange too early.';
      END IF;

      -- 跨訊息分開打：最近 10 分鐘內最多 5 則 + 新訊息串接，嚴格規則判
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
