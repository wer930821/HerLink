import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Animated, Easing, Pressable, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { findOrJoinRandomMatch, leaveRandomQueue } from "../lib/random-chat";
import { colors, radii, spacing, typography } from "../theme";


type Star = { id: number; left: number; top: number; size: number; gold: boolean };

function makeStar(id: number): Star {
  return {
    id,
    left: 4 + Math.random() * 86,
    top: Math.random() * 78,
    size: 26 + Math.random() * 18,
    gold: Math.random() < 0.35,
  };
}

// 等待配對小遊戲：星星慢慢飄，點到就收集起來。
// 純本地互動，不影響配對輪詢；配到人畫面直接切走。
function StarCollectGame() {
  const [stars, setStars] = useState<Star[]>(() => [0, 1, 2, 3, 4, 5].map(makeStar));
  const [collected, setCollected] = useState(0);
  const nextId = useRef(6);
  const drift = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(drift, { toValue: 1, duration: 2600, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(drift, { toValue: 0, duration: 2600, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])
    );
    anim.start();
    return () => anim.stop();
  }, [drift]);

  const collect = (id: number) => {
    setCollected((c) => c + 1);
    setStars((prev) => prev.map((s) => (s.id === id ? makeStar(nextId.current++) : s)));
  };

  return (
    <View style={styles.gameArea}>
      <Text style={styles.gameHint}>等待時點星星收集 ⭐ 已收集 {collected} 顆</Text>
      {stars.map((s, i) => (
        <Animated.View
          key={s.id}
          style={{
            position: "absolute",
            left: `${s.left}%`,
            top: `${s.top}%`,
            transform: [
              { translateY: drift.interpolate({ inputRange: [0, 1], outputRange: [0, i % 2 ? -14 : 14] }) },
            ],
          }}
        >
          <Pressable onPress={() => collect(s.id)} hitSlop={10} accessibilityLabel="收集星星">
            <Text style={{ fontSize: s.size, color: s.gold ? "#E8A33D" : "#4A90D9" }}>★</Text>
          </Pressable>
        </Animated.View>
      ))}
    </View>
  );
}

export default function RandomMatchScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ auto?: string | string[] }>();
  const autoJoin = useMemo(
    () => (Array.isArray(params.auto) ? params.auto[0] === "1" : params.auto === "1"),
    [params.auto]
  );
  const [waiting, setWaiting] = useState(false);
  const [joining, setJoining] = useState(false);
  const joinBusyRef = useRef(false);
  const mountedRef = useRef(true);
  // True only for the explicit first press, consumed by the next join().
  // Polls every 5s while waiting must NOT set this, otherwise the server
  // would skip the matched early-return and the first waiter would be
  // stuck again. Pressing "new match" again sets it true again.
  const newMatchRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const join = async () => {
    if (joinBusyRef.current) {
      return;
    }
    joinBusyRef.current = true;
    setJoining(true);
    try {
      const newMatch = newMatchRef.current;
      newMatchRef.current = false;
      const result = await findOrJoinRandomMatch(newMatch);
      if (!mountedRef.current) {
        return;
      }
      if (result?.status === "matched" && result.session_id) {
        router.replace({
          pathname: "/random-session/[sessionId]",
          params: { sessionId: result.session_id },
        } as never);
        return;
      }
      setWaiting(true);
    } catch (error) {
      if (mountedRef.current) {
        setWaiting(false);
        Alert.alert("目前無法配對", "請稍後再試。");
      }
    } finally {
      joinBusyRef.current = false;
      if (mountedRef.current) {
        setJoining(false);
      }
    }
  };

  useEffect(() => {
    if (autoJoin) {
      setWaiting(true);
      newMatchRef.current = true;
      void join();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!waiting) {
      return;
    }
    const timer = setInterval(() => void join(), 5000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting]);

  const stopWaiting = async () => {
    joinBusyRef.current = true;
    try {
      await leaveRandomQueue();
      if (mountedRef.current) {
        setWaiting(false);
      }
    } catch (error) {
      if (mountedRef.current) {
        Alert.alert("目前無法停止", "請稍後再試。");
      }
    } finally {
      joinBusyRef.current = false;
    }
  };

  return (
    <View style={styles.root}>
      <Text style={styles.title}>{waiting ? "正在尋找聊天對象…" : "匿名即時聊天"}</Text>
      <Text style={styles.copy}>
        {waiting
          ? "找到對象會自動進入聊天室。停止後不會保留在佇列中。"
          : "配對後可以隨時離開、封鎖或檢舉。"}
      </Text>
      {waiting ? <StarCollectGame /> : null}
      <Pressable
        style={[styles.button, (joining || waiting) && styles.buttonWaiting]}
        disabled={joining}
        onPress={() => {
          if (!waiting) newMatchRef.current = true;
          void (waiting ? stopWaiting() : join());
        }}
      >
        <Text style={[styles.buttonText, waiting && styles.buttonTextWaiting]}>
          {joining ? "處理中…" : waiting ? "停止等待" : "開始配對"}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: "center",
    padding: spacing.xl,
    backgroundColor: colors.background,
  },
  title: {
    color: colors.text,
    ...typography.title,
  },
  copy: {
    marginTop: spacing.md,
    color: colors.textMuted,
    fontSize: 16,
    lineHeight: 24,
  },
  button: {
    marginTop: spacing.xxl,
    borderRadius: radii.lg,
    backgroundColor: colors.primary,
    paddingVertical: spacing.lg,
    alignItems: "center",
  },
  buttonWaiting: {
    backgroundColor: colors.surfaceStrong,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  buttonTextWaiting: {
    color: colors.text,
  },
  gameArea: {
    marginTop: spacing.xl,
    height: 260,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: "hidden",
  },
  gameHint: {
    marginTop: spacing.md,
    textAlign: "center",
    color: colors.textMuted,
    fontSize: 14,
  },
  buttonText: {
    color: colors.primaryText,
    ...typography.bodyStrong,
  },
});
