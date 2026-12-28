-- 簡字也要封＋英文分開打也禁（2026-12-28 站長交辦）
-- 接續 20261228235000（分開打防堵）與 20261228241000（matched_at 重配窗）。
-- 本檔只更新兩個判斷函式，觸發器與 matched_at 蓋章不動。
-- 新增：簡體平台字「赖」、QQ 平台、簡體動詞（换/给/传/私信/交换）、
-- 帐号/账号/号、联系方式、手机号/电话号码（含大陸手機號）、
-- 扫码加/二维码、换个地方聊、加好友+平台脈絡。
-- 誤擋防護：我在微信看文章、换衣服、联系不上、二维码扫不出来 不擋。
-- 前端 lib/contact-safety.ts 同規則。
--
-- 回滾：重跑 20261228235000 的兩個函式即可（觸發器不受影響）。

CREATE OR REPLACE FUNCTION public.message_contains_split_social_exchange(p_content TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  normalized TEXT;
  compact TEXT;
  platform TEXT := '(line|賴|赖|ig|instagram|telegram|tg|whatsapp|微信|wechat|discord|qq|snapchat|insta|ㄌㄞˋ|ㄌㄞ)';
  verb TEXT := '(加|換|换|改用|互加|交換|交换|私訊|私信|私我|密我|傳給我|传给我|給我|给我|給妳|給你|给你)';
  account_word TEXT := '(是|id|帳號|帐号|账号|號|号|account|is)';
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
    OR compact ~ '(^|[^0-9])(\+8869[0-9]{8}|09[0-9]{8}|1[3-9][0-9]{9})([^0-9]|$)'
    OR compact ~ (verb || '(個|个)?(我|妳|你)?(的)?' || platform)
    OR compact ~ (platform || '(聊|聯絡|联系|傳訊息|传讯息|私訊|私信)')
    OR compact ~ (platform || account_word || '[:：]?@?[a-z0-9]{2,}')
    OR compact ~ (platform || '[:：]@?[a-z0-9]{3,}')
    OR compact ~ (platform || '@[a-z0-9]{3,}')
    OR compact ~ '@[a-z0-9]{3,}(ig|instagram|telegram|tg|line|賴|赖|qq)'
    OR compact ~ '(私信我|私訊我|扫码加|掃碼加)'
    OR compact ~ '(換|换)(個|个)?地方(聊|聯絡|联系)'
    OR compact ~ '(給我|给我|給妳|給你|给你|你的|妳的|換|换|交換|交换)(個|个)?(聯絡方式|联系方式)'
    OR compact ~ '(聯絡方式|联系方式)(給我|给我|是)'
    OR compact ~ '(給我|给我|你的|妳的|我的是)(手機號|手机号|電話號碼|电话号码|電話|电话)'
    OR compact ~ '(手機號|手机号|電話號碼|电话号码)(是)?[:：]?(1[3-9][0-9]{9}|09[0-9]{8})'
    OR compact ~ '(扫|掃|發|发|給|给)(我|你|妳)?(的)?(二維碼|二维码)'
    OR compact ~ '(二維碼|二维码)(加我|加好友)'
    OR compact ~ ('(加好友|加我好友)(去|到)?' || platform)
    OR compact ~ (platform || '加好友')
    OR compact ~ '(你的|妳的)(微信号|微信號|账号|帐号|帳號|手机号|手機號)'
    OR compact ~ '(账号|帐号|帳號)(是)?[:：]?[a-z0-9]{3,}'
    OR compact ~ ('(addme|dmme|textme|messageme|findme|followme)(on)?' || platform)
    OR compact ~ ('(moveto|switchto|goto|letstakethisto)' || platform)
    OR compact ~ '(givemeyour|whatsyour|whatisyour)(number|phone|ig|instagram|insta|line|telegram|whatsapp|snapchat|qq|wechat|discord)'
    OR compact ~ ('add(my|meon)' || platform)
    OR compact ~ '(加|換|换)(我|你|妳)?lai([^a-z0-9]|$)'
    OR compact ~ '(line|賴|赖)(id|帳號|帐号|账号)';
END;
$$;

REVOKE ALL ON FUNCTION public.message_contains_split_social_exchange(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_contains_split_social_exchange(TEXT) TO service_role;

-- 單則判斷 = 拆字嚴格規則 OR 原寬鬆規則（含簡字）
CREATE OR REPLACE FUNCTION public.message_contains_social_exchange(p_content TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  normalized TEXT;
  platform TEXT := '(line|賴|赖|ig|instagram|telegram|tg|whatsapp|微信|wechat|discord|qq|snapchat|insta|ㄌㄞˋ|ㄌㄞ)';
  verb TEXT := '(加|換|换|改用|互加|交換|交换|私訊|私信|私我|密我|傳給我|传给我|給我|给我|給妳|給你|给你)';
  account_word TEXT := '(是|id|帳號|帐号|账号|號|号|account|is)';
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
    OR normalized ~ (verb || '[^。！？!?\n]{0,6}' || platform)
    OR normalized ~ (platform || '\s*(聊|聯絡|联系|傳訊息|传讯息|私訊|私信)')
    OR normalized ~ ('(我的|我)\s*' || platform || '\s*' || account_word || '\s*[:：]?\s*@?[a-z0-9._-]{2,}')
    OR normalized ~ (platform || '\s*' || account_word || '\s*(是)?\s*[:：]?\s*@?[a-z0-9._-]{3,}')
    OR normalized ~ (platform || '\s*[:：]\s*@?[a-z0-9._-]{3,}')
    OR normalized ~ (platform || '[^a-z0-9@]{0,8}@[a-z0-9._]{3,}')
    OR normalized ~ '@[a-z0-9._]{3,}[^a-z0-9@]{0,8}(ig|instagram|telegram|tg|line|賴|赖|qq)'
    OR normalized ~ 'whatsapp[^0-9]{0,8}\+?[0-9][0-9\s-]{7,}[0-9]'
    OR normalized ~ '(私信我|私訊我|扫码加|掃碼加)'
    OR normalized ~ '(換|换)(個|个)?地方(聊|聯絡|联系)'
    OR normalized ~ '(給我|给我|給妳|給你|给你|你的|妳的|換|换|交換|交换)[^。！？!?\n]{0,4}(聯絡方式|联系方式)'
    OR normalized ~ '(聯絡方式|联系方式)(給我|给我|是)'
    OR normalized ~ '(給我|给我|你的|妳的|我的是)[^。！？!?\n]{0,4}(手機號|手机号|電話號碼|电话号码|電話|电话)'
    OR normalized ~ '(手機號|手机号|電話號碼|电话号码)\s*(是)?\s*[:：]?\s*(1[3-9][0-9]{9}|09[0-9]{8})'
    OR normalized ~ '(扫|掃|發|发|給|给)[^。！？!?\n]{0,4}(二維碼|二维码)'
    OR normalized ~ '(二維碼|二维码)[^。！？!?\n]{0,4}(加我|加好友)'
    OR normalized ~ ('(加好友|加我好友)[^。！？!?\n]{0,6}' || platform)
    OR normalized ~ (platform || '[^。！？!?\n]{0,4}加好友')
    OR normalized ~ '(你的|妳的)(微信号|微信號|账号|帐号|帳號|手机号|手機號)'
    OR normalized ~ '(账号|帐号|帳號)\s*(是)?\s*[:：]?\s*[a-z0-9]{3,}'
    OR normalized ~ ('(add|dm|text|message|find|follow)\s+me\s+(on\s+)?' || platform)
    OR normalized ~ ('(move|switch|go)\s*(to|on)\s*' || platform)
    OR normalized ~ '(give me your|what''s your|what is your)\s*(number|phone|ig|instagram|insta|line|telegram|whatsapp|snapchat|qq|wechat|discord)'
    OR normalized ~ '\mdm me\M'
    OR normalized ~ ('add\s+(my|me\s+on)\s+' || platform)
    OR normalized ~ '(加|換|换)\s*(我|你|妳)?\s*lai\M'
    OR normalized ~ '(line|賴|赖)\s*(id|帳號|帐号|账号)';
END;
$$;

REVOKE ALL ON FUNCTION public.message_contains_social_exchange(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_contains_social_exchange(TEXT) TO service_role;
