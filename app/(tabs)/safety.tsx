import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useFocusEffect } from "expo-router/react-navigation";
import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Constants from "expo-constants";
import { colors, radii, spacing, typography } from "../../theme";
import { ChristmasDecor } from "../../components/ChristmasDecor";
import { useAuth } from "../../context/auth";
import { Alert } from "react-native";
import { requestAccountDeletion } from "../../lib/account";
import { getNativePushRegistrationStatus, registerNativePushToken, type PushRegistrationStatus } from "../../lib/native-push";

const safetyTips = [
  ["金錢與投資要求", "匿名聊天中若有人要求匯款、轉帳、投資或代購，請直接提高警覺。"],
  ["不要提供驗證碼", "不要提供一次性驗證碼、密碼、銀行資料或可用來登入帳號的驗證碼。"],
  ["外部連結", "開啟陌生連結前先確認網址；可疑網站不要輸入帳號或付款資料。"],
  ["封鎖與檢舉", "在匿名聊天室內可直接封鎖或檢舉對方，封鎖後該段對話會結束。"],
];

const settings = [
  { label: "永久恢復碼", detail: "保留匿名身分與聊天室", path: "/recovery", icon: "key-outline" },
  { label: "帳號登入／綁定", detail: "保護目前匿名資料", path: "/account-login", icon: "person-circle-outline" },
  { label: "支持 HerLink", detail: "自願贊助營運費用", path: "/support", icon: "heart-outline" },
  { label: "隱私權政策", detail: "資料與權限說明", path: "/privacy", icon: "shield-outline" },
  { label: "使用條款", detail: "使用規範與責任", path: "/terms", icon: "document-text-outline" },
];

const pushStateLabels: Record<PushRegistrationStatus["state"], string> = {
  not_attempted: "尚未嘗試註冊",
  no_project_id: "找不到 Expo 專案 ID",
  permission_denied: "通知權限未授權",
  token_ok: "已註冊",
  failed: "註冊失敗",
};

export default function SafetyScreen() {
  const router = useRouter();
  const { signOut, user } = useAuth();
  const [pushStatus, setPushStatus] = useState<PushRegistrationStatus>(() => getNativePushRegistrationStatus());
  const [pushBusy, setPushBusy] = useState(false);
  useFocusEffect(useCallback(() => {
    setPushStatus(getNativePushRegistrationStatus());
  }, []));
  const retryPushRegistration = () => {
    if (pushBusy) return;
    setPushBusy(true);
    void registerNativePushToken()
      .catch(() => {})
      .finally(() => {
        setPushStatus(getNativePushRegistrationStatus());
        setPushBusy(false);
      });
  };
  const insets = useSafeAreaInsets();
  const accountEmail = user && !user.is_anonymous ? (user.email ?? null) : null;
  // Google Play 版隱藏贊助入口（Play 付款政策），側載版照常顯示。
  const isPlayStoreBuild = Constants.expoConfig?.extra?.playStoreBuild === true;
  const rows = settings
    .filter((item) => !isPlayStoreBuild || item.path !== "/support")
    .map((item) =>
      item.path === "/account-login" && accountEmail
        ? { ...item, detail: accountEmail }
        : item
    );

  const deleteAccount = () => {
    Alert.alert("刪除帳號", "這會永久刪除登入帳號與相關資料，且無法復原。匿名聊天室也可能無法再取回。確定要繼續嗎？", [
      { text: "取消", style: "cancel" },
      {
        text: "確認刪除",
        style: "destructive",
        onPress: () => void (async () => {
          try {
            await requestAccountDeletion();
            await signOut();
          } catch {
            Alert.alert("刪除失敗", "目前無法刪除帳號，請稍後再試或聯絡站長。");
          }
        })(),
      },
    ]);
  };

  return (
    <View style={styles.root}>
      <ChristmasDecor topOffset={0} />
      <ScrollView style={styles.container} contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.xl }]}>
        <Text style={styles.eyebrow}>HerLink 設定中心</Text>
        <Text style={styles.title}>安全與設定</Text>
        <Text style={styles.subtitle}>管理匿名身分、恢復方式與使用安全。</Text>

        <Text style={styles.sectionTitle}>帳號與支援</Text>
        <View style={styles.list}>
          {rows.map((item) => (
            <Pressable key={item.path} style={styles.row} onPress={() => router.push(item.path as never)}>
              <View style={styles.iconWrap}>
                <Ionicons name={item.icon as never} size={21} color={colors.accent} />
              </View>
              <View style={styles.rowBody}>
                <Text style={styles.rowTitle}>{item.label}</Text>
                <Text style={styles.rowDetail}>{item.detail}</Text>
              </View>
              <Ionicons name="chevron-forward" size={19} color={colors.textSoft} />
            </Pressable>
          ))}
        </View>

        {/* 推播診斷區 (#127/#128) 已完成任務：通知已正常跳出，註冊成功時
            不再顯示，避免測試員與一般使用者看到診斷雜訊。註冊失敗、
            權限未授權或找不到專案 ID 時仍會自動出現，萬一又壞掉不用
            再發一版診斷版就能看到原因。後台的 token 註冊邏輯不變，
            只是這段 UI 依狀態隱藏。 */}
        {pushStatus.state !== "token_ok" ? (
          <>
            <Text style={styles.sectionTitle}>推播通知狀態</Text>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>狀態：{pushStateLabels[pushStatus.state]}</Text>
              <Text style={styles.cardBody}>Expo 專案 ID：{pushStatus.projectIdPresent ? "有" : "沒有"}</Text>
              <Text style={styles.cardBody}>通知權限：{pushStatus.permissionGranted === null ? "未知" : pushStatus.permissionGranted ? "已授權" : "未授權"}</Text>
              {pushStatus.step ? <Text style={styles.cardBody}>卡住步驟：{pushStatus.step}</Text> : null}
              {pushStatus.tokenPrefix ? <Text style={styles.cardBody}>Token 前綴：{pushStatus.tokenPrefix}</Text> : null}
              {pushStatus.error ? <Text style={styles.cardBody}>錯誤：{pushStatus.error}</Text> : null}
              {pushStatus.updatedAt ? <Text style={styles.cardBody}>最後嘗試：{pushStatus.updatedAt}</Text> : null}
              <Text style={styles.cardBody}>如果這裡顯示註冊失敗，請把錯誤那一行截圖給站長；如果顯示已註冊卻還是收不到通知，再查後端寄送紀錄。</Text>
            </View>
            <Pressable style={styles.retryPush} onPress={retryPushRegistration}>
              <Text style={styles.retryPushText}>{pushBusy ? "重新註冊中…" : "重新註冊推播"}</Text>
            </Pressable>
          </>
        ) : null}

        <Text style={styles.sectionTitle}>匿名聊天安全</Text>
        <View style={styles.notice}>
          <Text style={styles.noticeTitle}>匿名不等於沒有風險</Text>
          <Text style={styles.noticeBody}>不要因為沒有公開真實資料就降低警覺。遇到要求金錢、個資或移往可疑平台的情況，直接離開。</Text>
        </View>
        {safetyTips.map(([title, body]) => (
          <View key={title} style={styles.card}>
            <Text style={styles.cardTitle}>{title}</Text>
            <Text style={styles.cardBody}>{body}</Text>
          </View>
        ))}

        <Pressable style={styles.deleteAccount} onPress={deleteAccount}>
          <Ionicons name="trash-outline" size={20} color={colors.error} />
          <Text style={styles.signOutText}>刪除帳號與資料</Text>
        </Pressable>

        <Pressable style={styles.signOut} onPress={() => void signOut()}>
          <Ionicons name="log-out-outline" size={20} color={colors.error} />
          <Text style={styles.signOutText}>登出</Text>
        </Pressable>

        <Text style={styles.versionText}>
          HerLink 版本 {Constants.expoConfig?.version ?? "未知"}
          {Constants.nativeBuildVersion ? `（${Constants.nativeBuildVersion}）` : ""}
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  container: { flex: 1 },
  content: { width: "100%", maxWidth: 720, alignSelf: "center", padding: spacing.xl, paddingTop: spacing.xxxl + 12, paddingBottom: 120 },
  eyebrow: { color: colors.accent, ...typography.eyebrow },
  title: { marginTop: spacing.sm, color: colors.text, ...typography.title },
  subtitle: { marginTop: spacing.md, color: colors.textMuted, ...typography.body },
  sectionTitle: { marginTop: spacing.xxl, marginBottom: spacing.md, color: colors.text, ...typography.cardTitle },
  list: { gap: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  iconWrap: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceSecondary },
  rowBody: { flex: 1 },
  rowTitle: { color: colors.text, ...typography.bodyStrong },
  rowDetail: { marginTop: 2, color: colors.textSoft, ...typography.caption },
  notice: { padding: spacing.lg, borderRadius: radii.lg, backgroundColor: colors.surfaceStrong, borderWidth: 1, borderColor: colors.borderStrong },
  noticeTitle: { color: colors.text, ...typography.cardTitle },
  noticeBody: { marginTop: spacing.sm, color: colors.textMuted, ...typography.body },
  card: { marginTop: spacing.md, padding: spacing.lg, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  cardTitle: { color: colors.text, ...typography.cardTitle },
  cardBody: { marginTop: spacing.sm, color: colors.textMuted, ...typography.body },
  retryPush: { marginTop: spacing.md, minHeight: 52, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.accent, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
  retryPushText: { color: colors.accent, ...typography.bodyStrong },
  deleteAccount: { marginTop: spacing.xl, minHeight: 52, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.error, backgroundColor: colors.errorSurface, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
  signOut: { marginTop: spacing.xxl, minHeight: 52, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.error, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
  signOutText: { color: colors.error, ...typography.bodyStrong },
  versionText: { marginTop: spacing.xl, textAlign: "center", color: colors.textSoft, ...typography.caption },
});
