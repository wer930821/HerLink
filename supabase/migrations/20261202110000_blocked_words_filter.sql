-- 禁詞過濾（2026-12-02，站長信箱「撿雨鬧鐘」建議：設禁詞或 AI 過濾，避免怪人亂講話）。
--
-- 本 migration 做四件事：
-- 1. 建表 public.blocked_words（禁詞清單），開 RLS、不加 policy，
-- 只有 SECURITY DEFINER 函式（以 owner 身分執行）存取得到，
-- 前端 anon/authenticated 讀不到清單本身。
-- 2. 種子資料 81 個禁詞（清單列 82 筆，「白痴」繁簡重複由 ON CONFLICT 去重），
-- 分三類：zh_profanity（繁中髒話/人身攻擊，含常見簡體寫法）、
-- en_profanity（英文 profanity）、
-- harassment（騷擾/招攬用語）。刻意不放單字或短詞（如單一個
-- 「幹」「死」「ass」），避免誤傷正常詞彙。清單可由站長之後
-- 直接 INSERT/DELETE 調整，不用改程式。
-- 3. 函式 public.message_contains_blocked_word(p_content)：先正規化
-- （全形轉半形、轉小寫、移除空白與常見分隔符號.·-_* 等，
-- 防 f.u.c.k、幹 你 娘 這類拆字規避），再逐一子字串比對。
-- 4. 在 random_chat_messages 上加 BEFORE INSERT / BEFORE UPDATE OF content
-- 觸發器（enforce_blocked_words），文字訊息寫入或編輯時命中禁詞直接
-- RAISE EXCEPTION 'Message contains blocked words.'，整筆交易回滾、
-- 訊息不寫入。刻意做在資料表層而非改寫送訊 RPC：2026-12-02 實測
-- production 的 send_random_message 函式定義與 repo migrations 不一致
-- （production 有兩個 overload：9 參數 TABLE 版與 6 參數 jsonb 版，
-- 且函式本體用 user_a_id/receiver_id 等 repo 版沒有的欄位），
-- 表層攔截可涵蓋所有送訊/編輯路徑，不受函式版本差異影響。
-- 既有 analyze_random_message_risk 風險標記邏輯完全不變。
-- 註：production 的 6 參數 jsonb 版 send_random_message（repo 內不存在）
-- 已於 2026-12-02 另行手動在函式內加同一道檢查，與觸發器重複但無害。
--
-- 影響範圍：web（apps/web/lib/supabase.ts sendRandomMessage）與
-- Expo App（lib/random-chat.ts sendRandomText / editRandomMessage）
-- 都走同一個 RPC，migration 生效後兩邊同時受保護；client 端另有
-- 錯誤訊息對應（把 'Message contains blocked words.' 顯示成繁中提示）。
--
-- 執行方式：請站長在 Supabase SQL Editor 執行本檔案（正式 DB 的
-- migration 一律由站長執行；2026-12-02 本檔第 1–3 段與觸發器段
-- 已由站長核准後在 production 執行並驗證生效）。
--
-- Rollback：
-- 1. DROP TRIGGER IF EXISTS trg_block_banned_words_insert ON public.random_chat_messages;
--    DROP TRIGGER IF EXISTS trg_block_banned_words_update ON public.random_chat_messages;
--    DROP FUNCTION IF EXISTS public.enforce_blocked_words();
-- 2. DROP FUNCTION IF EXISTS public.message_contains_blocked_word(TEXT);
-- 3. DROP TABLE IF EXISTS public.blocked_words;
-- （production 6 參數 jsonb 版函式內的檢查如需移除，須手動重建該函式。）

-- ================= 1. blocked_words 表 =================

CREATE TABLE IF NOT EXISTS public.blocked_words (
word TEXT PRIMARY KEY,
category TEXT,
created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.blocked_words ENABLE ROW LEVEL SECURITY;

-- 不加任何 policy；再明確收回前端角色的表權限，只有 definer 函式
-- （owner 身分）與 service_role 能存取。
REVOKE ALL ON TABLE public.blocked_words FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.blocked_words TO service_role;

-- ================= 2. 種子禁詞 =================
-- 儲存形式一律已正規化：小寫、無空白、無分隔符號。
-- 注意（供站長調整）：「垃圾」可能誤傷「倒垃圾/垃圾車」，
-- 「廢物」可能誤傷「廢物利用」；若實際使用上誤傷多，
-- 可 DELETE 這兩列或改成更長的詞組。

INSERT INTO public.blocked_words (word, category) VALUES
-- zh_profanity：繁中髒話 / 人身攻擊
('幹你娘', 'zh_profanity'),
('幹你媽', 'zh_profanity'),
('操你媽', 'zh_profanity'),
('操你娘', 'zh_profanity'),
('幹拎娘', 'zh_profanity'),
('幹林娘', 'zh_profanity'),
('塞拎娘', 'zh_profanity'),
('雞掰', 'zh_profanity'),
('機掰', 'zh_profanity'),
('靠北', 'zh_profanity'),
('操逼', 'zh_profanity'),
('幹逼', 'zh_profanity'),
('賤人', 'zh_profanity'),
('賤貨', 'zh_profanity'),
('婊子', 'zh_profanity'),
('騷貨', 'zh_profanity'),
('破麻', 'zh_profanity'),
('去死', 'zh_profanity'),
('死全家', 'zh_profanity'),
('垃圾', 'zh_profanity'),
('廢物', 'zh_profanity'),
('廢柴', 'zh_profanity'),
('白癡', 'zh_profanity'),
('白痴', 'zh_profanity'),
('智障', 'zh_profanity'),
('腦殘', 'zh_profanity'),
('王八蛋', 'zh_profanity'),
('混蛋', 'zh_profanity'),
('畜生', 'zh_profanity'),
('禽獸', 'zh_profanity'),
('不要臉', 'zh_profanity'),
('滾蛋', 'zh_profanity'),
('人渣', 'zh_profanity'),
('敗類', 'zh_profanity'),
('狗娘養的', 'zh_profanity'),
('狗東西', 'zh_profanity'),
('死變態', 'zh_profanity'),
-- zh_profanity：常見簡體寫法
('干你娘', 'zh_profanity'),
('干你妈', 'zh_profanity'),
('操你妈', 'zh_profanity'),
('贱人', 'zh_profanity'),
('贱货', 'zh_profanity'),
('骚货', 'zh_profanity'),
('废物', 'zh_profanity'),
('白痴', 'zh_profanity'),
('禽兽', 'zh_profanity'),
('败类', 'zh_profanity'),
('狗娘养的', 'zh_profanity'),
-- en_profanity：英文 profanity（子字串比對，fuck 已涵蓋 fucking 等）
('fuck', 'en_profanity'),
('bitch', 'en_profanity'),
('asshole', 'en_profanity'),
('bastard', 'en_profanity'),
('shit', 'en_profanity'),
('dick', 'en_profanity'),
('pussy', 'en_profanity'),
('whore', 'en_profanity'),
('slut', 'en_profanity'),
('cunt', 'en_profanity'),
('nigger', 'en_profanity'),
('nigga', 'en_profanity'),
('faggot', 'en_profanity'),
('retard', 'en_profanity'),
-- harassment：騷擾 / 招攬用語
('約炮', 'harassment'),
('約砲', 'harassment'),
('打炮', 'harassment'),
('打砲', 'harassment'),
('一夜情', 'harassment'),
('援交', 'harassment'),
('包養', 'harassment'),
('買春', 'harassment'),
('賣淫', 'harassment'),
('嫖妓', 'harassment'),
('嫖客', 'harassment'),
('裸聊', 'harassment'),
('裸照', 'harassment'),
('奶照', 'harassment'),
('脫衣', 'harassment'),
('脫光', 'harassment'),
('性交易', 'harassment'),
('性服務', 'harassment'),
('雛妓', 'harassment'),
('幼齒', 'harassment')
ON CONFLICT (word) DO NOTHING;

-- ================= 3. 禁詞比對函式 =================

CREATE OR REPLACE FUNCTION public.message_contains_blocked_word(p_content TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
normalized TEXT;
BEGIN
IF p_content IS NULL THEN
RETURN FALSE;
END IF;

-- 正規化：全形英數字轉半形 → 轉小寫 → 移除空白與常見分隔符號，
-- 防 f.u.c.k、f u c k、幹 你 娘、ｆｕｃｋ 這類拆字規避。
normalized:= regexp_replace(
lower(translate(p_content,
'ＡＢＣＤＥＦＧＨＩＪＫＬＭＮＯＰＱＲＳＴＵＶＷＸＹＺａｂｃｄｅｆｇｈｉｊｋｌｍｎｏｐｑｒｓｔｕｖｗｘｙｚ０１２３４５６７８９',
'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789')),
'[\s\.\-_\*·・/\\|~`''"!！?？,，、:：;；()（）\[\]{}<>《》]+',
'',
'g'
);

IF normalized = '' THEN
RETURN FALSE;
END IF;

RETURN EXISTS (
SELECT 1
FROM public.blocked_words bw
WHERE strpos(normalized, bw.word) > 0
);
END;
$$;

-- 只給 definer RPC 內部呼叫與 service_role，不開放前端直接探測清單。
REVOKE ALL ON FUNCTION public.message_contains_blocked_word(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_contains_blocked_word(TEXT) TO service_role;

-- ================= 4. 觸發器：在資料表層攔截禁詞 =================
-- 2026-12-02 production 實測：send_random_message 有兩個 overload
-- （9 參數 TABLE 版、6 參數 jsonb 版），函式本體與 repo migrations
-- 不一致，故不在函式內加檢查，改在 random_chat_messages 寫入/編輯時
-- 由觸發器攔截，涵蓋所有路徑。命中時 RAISE EXCEPTION
-- 'Message contains blocked words.'，整筆交易回滾，訊息不寫入；
-- client 端把此錯誤顯示成繁中提示。

CREATE OR REPLACE FUNCTION public.enforce_blocked_words()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.message_type = 'text' AND NEW.content IS NOT NULL AND public.message_contains_blocked_word(NEW.content) THEN
    RAISE EXCEPTION 'Message contains blocked words.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_block_banned_words_insert ON public.random_chat_messages;
CREATE TRIGGER trg_block_banned_words_insert
BEFORE INSERT ON public.random_chat_messages
FOR EACH ROW EXECUTE FUNCTION public.enforce_blocked_words();

DROP TRIGGER IF EXISTS trg_block_banned_words_update ON public.random_chat_messages;
CREATE TRIGGER trg_block_banned_words_update
BEFORE UPDATE OF content ON public.random_chat_messages
FOR EACH ROW EXECUTE FUNCTION public.enforce_blocked_words();
