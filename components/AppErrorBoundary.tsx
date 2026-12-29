import type { ErrorBoundaryProps } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";

// 全 App 共用的錯誤保護畫面（比照網頁版 error.tsx 的淺藍樣式）。
// render 期出錯時顯示這頁＋「重新載入」，不要整頁黑屏卡死。
export function AppErrorFallback({ retry }: ErrorBoundaryProps) {
  return (
    <View style={styles.root}>
      <Text style={styles.star} accessibilityElementsHidden>
        ⭐
      </Text>
      <Text style={styles.title}>畫面出錯了</Text>
      <Text style={styles.body}>
        抱歉，畫面剛剛出了點問題。{"\n"}
        按下面重新載入，通常就能回來，聊天紀錄不會消失。
      </Text>
      <Pressable
        style={styles.button}
        onPress={() => {
          void retry();
        }}
      >
        <Text style={styles.buttonText}>重新載入</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 16,
    padding: 24,
    backgroundColor: "#eaf4ff",
  },
  star: { fontSize: 44 },
  title: { fontSize: 20, fontWeight: "700", color: "#173a5e" },
  body: { textAlign: "center", lineHeight: 26, color: "#3d5a7a" },
  button: {
    borderRadius: 999,
    paddingVertical: 12,
    paddingHorizontal: 32,
    backgroundColor: "#4a90d9",
  },
  buttonText: { fontSize: 16, fontWeight: "600", color: "#ffffff" },
});
