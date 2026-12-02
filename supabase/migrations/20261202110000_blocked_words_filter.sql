-- 禁詞過濾（2026-12-02，站長信箱「撿雨鬧鐘」建議：設禁詞或 AI 過濾，避免怪人亂講話）。
--
-- 本 migration 做四件事：
-- 1. 建表 public.blocked_words（禁詞清單），開 RLS、不加 policy，
-- 只有 SECURITY DEFINER 函式（以 owner 身分執行）存取得到，
-- 前端 anon/authenticated 讀不到清單本身。
-- 2. 種子資料 82 個禁詞，分三類：zh_profanity（繁中髒話/人身攻擊，
-- 含常見簡體寫法）、en_profanity（英文 profanity）、
-- harassment（騷擾/招攬用語）。刻意不放單字或短詞（如單一個
-- 「幹」「死」「ass」），避免誤傷正常詞彙。清單可由站長之後
-- 直接 INSERT/DELETE 調整，不用改程式。
-- 3. 函式 public.message_contains_blocked_word(p_content)：先正規化
-- （全形轉半形、轉小寫、移除空白與常見分隔符號.·-_* 等，
-- 防 f.u.c.k、幹 你 娘 這類拆字規避），再逐一子字串比對。
-- 4. 改寫 send_random_message（基準：20261006183000 的 9 參數媒體/回覆版，
-- 只在文字路徑 INSERT 前加一道檢查）與 edit_random_message
-- （基準：20261007210000，只加同一道檢查）。命中禁詞直接
-- RAISE EXCEPTION 'Message contains blocked words.'，訊息不送出、
-- 不寫入 random_chat_messages，也不產生 fraud_risk_events。
-- 既有 analyze_random_message_risk 風險標記邏輯完全不變。
--
-- 影響範圍：web（apps/web/lib/supabase.ts sendRandomMessage）與
-- Expo App（lib/random-chat.ts sendRandomText / editRandomMessage）
-- 都走同一個 RPC，migration 生效後兩邊同時受保護；client 端另有
-- 錯誤訊息對應（把 'Message contains blocked words.' 顯示成繁中提示）。
--
-- 執行方式：請站長在 Supabase SQL Editor 執行本檔案（正式 DB 的
-- migration 一律由站長執行）。執行前請先確認 production 是否另有
-- send_random_message(uuid,text,uuid) 三參數 overload
-- （20261007030000_use_stable_identity_for_recovered_chat_access.sql
-- 曾以 pg_get_functiondef 修補該簽名，但 repo 內找不到它的建立紀錄）：
-- SELECT pg_get_function_identity_arguments(oid)
-- FROM pg_proc WHERE proname = 'send_random_message';
-- 若三參數版存在且仍被舊 client 使用，需比照本檔在該版也加上檢查，
-- 或直接 DROP（現行 web/App client 都走 9 參數版）。
--
-- Rollback：
-- 1. 重跑 20261006183000 中 send_random_message 的 CREATE OR REPLACE
-- 段落與 20261007210000 中 edit_random_message 的定義，還原上一版。
-- 2. DROP FUNCTION IF EXISTS public.message_contains_blocked_word(TEXT);
-- 3. DROP TABLE IF EXISTS public.blocked_words;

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

-- ================= 4a. send_random_message：送出前加禁詞檢查 =================
-- 基準：20261006183000_recovered_chat_media_reply_access.sql 的 9 參數版，
-- 完整複製，只在文字路徑的長度檢查後、INSERT 前加一道禁詞檢查。

CREATE OR REPLACE FUNCTION public.send_random_message(
p_session_id UUID,
p_content TEXT DEFAULT NULL,
p_message_type TEXT DEFAULT 'text',
p_media_path TEXT DEFAULT NULL,
p_media_mime TEXT DEFAULT NULL,
p_media_size BIGINT DEFAULT NULL,
p_media_width INTEGER DEFAULT NULL,
p_media_height INTEGER DEFAULT NULL,
p_reply_to_message_id UUID DEFAULT NULL
)
RETURNS TABLE (
id UUID, session_id UUID, content TEXT, created_at TIMESTAMPTZ, is_mine BOOLEAN,
risk_level TEXT, risk_types TEXT[], message_type TEXT, media_path TEXT, media_mime TEXT,
media_size BIGINT, media_width INTEGER, media_height INTEGER, reply_to_message_id UUID,
reply_message_id UUID, reply_is_mine BOOLEAN, reply_message_type TEXT,
reply_body TEXT, reply_media_path TEXT
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
actor_id UUID:= public.resolve_active_anonymous_chat_identity();
auth_user_id UUID:= auth.uid();
cleaned_content TEXT:= btrim(COALESCE(p_content,''));
normalized_type TEXT:= lower(btrim(COALESCE(p_message_type,'text')));
normalized_mime TEXT:= lower(btrim(COALESCE(p_media_mime,'')));
detected_risk_level TEXT:= 'low';
detected_risk_types TEXT[]:= ARRAY[]::TEXT[];
repeated_message BOOLEAN:= FALSE;
inserted_message_id UUID;
inserted_created_at TIMESTAMPTZ;
actual_size BIGINT:= 0;
actual_mime TEXT:= '';
object_found BOOLEAN:= FALSE;
media_path_prefix TEXT;
BEGIN
IF actor_id IS NULL OR auth_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
IF normalized_type NOT IN ('text','image') THEN RAISE EXCEPTION 'Unsupported message type.'; END IF;

PERFORM public.reconcile_profile_enforcement_status(actor_id);
IF NOT public.is_profile_eligible(actor_id) THEN RAISE EXCEPTION 'Your account is not available.'; END IF;
IF NOT EXISTS (
SELECT 1 FROM public.random_chat_sessions s
WHERE s.id=p_session_id AND s.status='active' AND (s.user_a=actor_id OR s.user_b=actor_id)
) THEN RAISE EXCEPTION 'This session is not available.'; END IF;

IF p_reply_to_message_id IS NOT NULL AND NOT EXISTS (
SELECT 1 FROM public.random_chat_messages t
WHERE t.id=p_reply_to_message_id AND t.session_id=p_session_id
) THEN RAISE EXCEPTION 'Reply target is not available.'; END IF;

IF normalized_type='image' THEN
PERFORM public.check_random_action_rate_limit('send_image_message',3,INTERVAL '1 minute',jsonb_build_object('session_id',p_session_id::TEXT));
PERFORM public.check_random_action_rate_limit('send_image_message_daily',30,INTERVAL '24 hours',jsonb_build_object('session_id',p_session_id::TEXT));

IF normalized_mime NOT IN ('image/jpeg','image/png','image/webp') THEN
INSERT INTO public.chat_media_audit(user_id,session_id,action,reason,media_path)
VALUES(actor_id,p_session_id,'invalid_mime',normalized_mime,p_media_path);
RAISE EXCEPTION 'Unsupported media type.';
END IF;
IF COALESCE(p_media_size,0)<1 OR COALESCE(p_media_size,0)>5242880 THEN
INSERT INTO public.chat_media_audit(user_id,session_id,action,reason,media_path,metadata)
VALUES(actor_id,p_session_id,'invalid_size','media_size_out_of_range',p_media_path,jsonb_build_object('declared_size',p_media_size));
RAISE EXCEPTION 'Media size is not allowed.';
END IF;
IF COALESCE(p_media_width,0)<1 OR COALESCE(p_media_width,0)>8192 OR COALESCE(p_media_height,0)<1 OR COALESCE(p_media_height,0)>8192 THEN
INSERT INTO public.chat_media_audit(user_id,session_id,action,reason,media_path)
VALUES(actor_id,p_session_id,'invalid_dimensions','dimensions_out_of_range',p_media_path);
RAISE EXCEPTION 'Media dimensions are not allowed.';
END IF;

-- Storage ownership stays bound to the currently authenticated device principal;
-- chat authorship stays bound to the stable recovered anonymous identity.
media_path_prefix:= p_session_id::TEXT || '/' || auth_user_id::TEXT || '/';
IF p_media_path IS NULL OR left(p_media_path,length(media_path_prefix))<>media_path_prefix
OR public.chat_media_path_session_id(p_media_path) IS DISTINCT FROM p_session_id THEN
INSERT INTO public.chat_media_audit(user_id,session_id,action,reason,media_path)
VALUES(actor_id,p_session_id,'unauthorized_path','media_path_not_owned',p_media_path);
RAISE EXCEPTION 'Media path is not allowed.';
END IF;

SELECT COALESCE((o.metadata->>'size')::BIGINT,0),lower(COALESCE(o.metadata->>'mimetype',''))
INTO actual_size,actual_mime
FROM storage.objects o WHERE o.bucket_id='chat-media' AND o.name=p_media_path LIMIT 1;
object_found:= FOUND;
IF NOT object_found THEN
INSERT INTO public.chat_media_audit(user_id,session_id,action,reason,media_path)
VALUES(actor_id,p_session_id,'missing_object','media_object_not_found',p_media_path);
RAISE EXCEPTION 'Media file was not found.';
END IF;
IF actual_size<>p_media_size OR actual_mime<>normalized_mime THEN
INSERT INTO public.chat_media_audit(user_id,session_id,action,reason,media_path,metadata)
VALUES(actor_id,p_session_id,'object_mismatch','media_metadata_mismatch',p_media_path,
jsonb_build_object('actual_size',actual_size,'declared_size',p_media_size,'actual_mime',actual_mime));
RAISE EXCEPTION 'Media file does not match.';
END IF;

INSERT INTO public.random_chat_messages(session_id,sender_id,content,risk_level,risk_types,message_type,media_path,media_mime,media_size,media_width,media_height,reply_to_message_id)
VALUES(p_session_id,actor_id,'[圖片]','low',ARRAY[]::TEXT[],'image',p_media_path,normalized_mime,p_media_size,p_media_width,p_media_height,p_reply_to_message_id)
RETURNING random_chat_messages.id INTO inserted_message_id;
ELSE
IF cleaned_content='' THEN RAISE EXCEPTION 'Message cannot be blank.'; END IF;
IF length(cleaned_content)>2000 THEN RAISE EXCEPTION 'Message is too long.'; END IF;
IF public.message_contains_blocked_word(cleaned_content) THEN RAISE EXCEPTION 'Message contains blocked words.'; END IF;
PERFORM public.check_random_action_rate_limit('send_random_message',5,INTERVAL '10 seconds',jsonb_build_object('session_id',p_session_id::TEXT));
SELECT r.risk_level,r.risk_types INTO detected_risk_level,detected_risk_types
FROM public.analyze_random_message_risk(cleaned_content) r;
SELECT EXISTS(SELECT 1 FROM public.random_chat_messages m
WHERE m.session_id=p_session_id AND m.sender_id=actor_id AND m.content=cleaned_content
AND m.created_at>=timezone('utc'::text,now())-INTERVAL '30 seconds') INTO repeated_message;
IF repeated_message THEN
detected_risk_types:=array_append(detected_risk_types,'repeated_message');
IF detected_risk_level='low' THEN detected_risk_level:='medium'; END IF;
END IF;
SELECT COALESCE(array_agg(item),ARRAY[]::TEXT[]) INTO detected_risk_types
FROM (SELECT DISTINCT item FROM unnest(detected_risk_types) item ORDER BY item) d;
INSERT INTO public.random_chat_messages(session_id,sender_id,content,risk_level,risk_types,message_type,reply_to_message_id)
VALUES(p_session_id,actor_id,cleaned_content,detected_risk_level,detected_risk_types,'text',p_reply_to_message_id)
RETURNING random_chat_messages.id,random_chat_messages.created_at INTO inserted_message_id,inserted_created_at;
END IF;

RETURN QUERY
SELECT m.id,m.session_id,m.content,m.created_at,TRUE,m.risk_level,m.risk_types,m.message_type,
m.media_path,m.media_mime,m.media_size,m.media_width,m.media_height,m.reply_to_message_id,
r.id,r.sender_id=actor_id,r.message_type,CASE WHEN r.message_type='image' THEN NULL ELSE r.content END,r.media_path
FROM public.random_chat_messages m LEFT JOIN public.random_chat_messages r ON r.id=m.reply_to_message_id
WHERE m.id=inserted_message_id;

IF normalized_type='text' AND detected_risk_level<>'low' THEN
INSERT INTO public.fraud_risk_events(user_id,session_id,message_id,risk_level,risk_types,created_at)
VALUES(actor_id,p_session_id,inserted_message_id,detected_risk_level,detected_risk_types,
COALESCE(inserted_created_at,timezone('utc'::text,now())));
END IF;
END;
$$;
GRANT EXECUTE ON FUNCTION public.send_random_message(UUID, TEXT, TEXT, TEXT, TEXT, BIGINT, INTEGER, INTEGER, UUID) TO authenticated, service_role;

-- ================= 4b. edit_random_message：編輯前加禁詞檢查 =================
-- 基準：20261007210000_repair_random_message_editing.sql，
-- 完整複製，只在長度檢查後加同一道禁詞檢查，避免先送正常訊息再編輯成禁詞。

create or replace function public.edit_random_message(p_message_id uuid, p_content text)
returns void
language plpgsql
security definer
set search_path = 'public'
as $function$
declare
actor_id uuid:= public.resolve_active_anonymous_chat_identity();
target public.random_chat_messages%rowtype;
cleaned_content text:= btrim(coalesce(p_content, ''));
detected_risk_level text:= 'low';
detected_risk_types text[]:= array[]::text[];
begin
if actor_id is null then raise exception 'Authentication required.'; end if;
if cleaned_content = '' then raise exception 'Message cannot be blank.'; end if;
if length(cleaned_content) > 2000 then raise exception 'Message is too long.'; end if;
if public.message_contains_blocked_word(cleaned_content) then raise exception 'Message contains blocked words.'; end if;

select * into target
from public.random_chat_messages
where id = p_message_id
for update;

if not found then raise exception 'Message not found.'; end if;
if target.sender_id <> actor_id then raise exception 'You can only edit your own message.'; end if;
if target.message_type <> 'text' then raise exception 'Only text messages can be edited.'; end if;
if target.recalled_at is not null then raise exception 'Recalled messages cannot be edited.'; end if;
if cleaned_content = target.content then return; end if;

select risk_row.risk_level, risk_row.risk_types
into detected_risk_level, detected_risk_types
from public.analyze_random_message_risk(cleaned_content) as risk_row;

update public.random_chat_messages
set content = cleaned_content,
edited_at = timezone('utc', now()),
risk_level = detected_risk_level,
risk_types = coalesce(detected_risk_types, array[]::text[])
where id = p_message_id;
end;
$function$;

revoke all on function public.edit_random_message(uuid, text) from public;
grant execute on function public.edit_random_message(uuid, text) to authenticated;
