import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, PanResponder, Pressable, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { findOrJoinRandomMatch, leaveRandomQueue } from "../lib/random-chat";
import { colors, radii, spacing, typography } from "../theme";


type FallingStar = { id: number; x: number; y: number; size: number; gold: boolean; speed: number };

const GAME_HEIGHT = 260;
const BASKET_WIDTH = 76;
const BASKET_Y = GAME_HEIGHT - 44;

// 等待配對小遊戲：接星星。星星從上方掉下來，手指左右拖籃子接。
// 接到加分、漏掉扣一顆心（3 顆），速度隨分數變快。純本地，不影響配對輪詢。
function CatchStarsGame() {
  const [width, setWidth] = useState(320);
  const [stars, setStars] = useState<FallingStar[]>([]);
  const [score, setScore] = useState(0);
  const [hearts, setHearts] = useState(3);
  const [over, setOver] = useState(false);
  const [flash, setFlash] = useState(0);
  const basketX = useRef(160);
  const [basketLeft, setBasketLeft] = useState(160 - BASKET_WIDTH / 2);
  const nextId = useRef(1);
  const scoreRef = useRef(0);
  const heartsRef = useRef(3);
  const overRef = useRef(false);

  const moveBasket = (x: number) => {
    const clamped = Math.max(BASKET_WIDTH / 2, Math.min(width - BASKET_WIDTH / 2, x));
    basketX.current = clamped;
    setBasketLeft(clamped - BASKET_WIDTH / 2);
  };

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => moveBasket(e.nativeEvent.locationX),
      onPanResponderMove: (e) => moveBasket(e.nativeEvent.locationX),
    })
  ).current;

  const restart = () => {
    scoreRef.current = 0; heartsRef.current = 3; overRef.current = false;
    setScore(0); setHearts(3); setOver(false); setStars([]);
  };

  useEffect(() => {
    const spawn = setInterval(() => {
      if (overRef.current) return;
      setStars((prev) => prev.length >= 5 ? prev : [...prev, {
        id: nextId.current++,
        x: 20 + Math.random() * Math.max(40, width - 40),
        y: -30,
        size: 26 + Math.random() * 14,
        gold: Math.random() < 0.3,
        speed: 2.2 + scoreRef.current * 0.12 + Math.random() * 1.2,
      }]);
    }, 750);
    const tick = setInterval(() => {
      if (overRef.current) return;
      setStars((prev) => {
        const next: FallingStar[] = [];
        for (const st of prev) {
          const y = st.y + st.speed;
          if (y >= BASKET_Y - 10 && y <= BASKET_Y + 26 && Math.abs(st.x - basketX.current) <= BASKET_WIDTH / 2 + 8) {
            scoreRef.current += st.gold ? 3 : 1;
            setScore(scoreRef.current);
            setFlash((f) => f + 1);
          } else if (y > GAME_HEIGHT) {
            heartsRef.current -= 1;
            setHearts(Math.max(0, heartsRef.current));
            if (heartsRef.current <= 0) { overRef.current = true; setOver(true); }
          } else {
            next.push({ ...st, y });
          }
        }
        return next;
      });
    }, 40);
    return () => { clearInterval(spawn); clearInterval(tick); };
  }, [width]);

  return (
    <View style={styles.gameArea} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} {...pan.panHandlers}>
      <Text style={styles.gameHint}>
        接星星 ⭐ 分數 {score}　{"❤️".repeat(Math.max(0, hearts))}{"🖤".repeat(3 - Math.max(0, hearts))}
      </Text>
      {stars.map((st) => (
        <Text key={st.id} style={{ position: "absolute", left: st.x - st.size / 2, top: st.y, fontSize: st.size, color: st.gold ? "#FFC95C" : "#7FB8FF" }}>★</Text>
      ))}
      {flash > 0 ? <Text key={flash} style={[styles.flashText, { left: basketX.current - 14 }]}>+</Text> : null}
      <View style={[styles.basket, { left: basketLeft }]}>
        <Text style={styles.basketText}>🧺</Text>
      </View>
      {over ? (
        <View style={styles.overOverlay}>
          <Text style={styles.overText}>遊戲結束！分數 {score}</Text>
          <Pressable style={styles.restartBtn} onPress={restart}>
            <Text style={styles.restartText}>再玩一次</Text>
          </Pressable>
        </View>
      ) : null}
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
      {waiting ? <CatchStarsGame /> : null}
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
  basket: {
    position: "absolute",
    bottom: 6,
    width: BASKET_WIDTH,
    alignItems: "center",
  },
  basketText: { fontSize: 38 },
  flashText: {
    position: "absolute",
    bottom: 52,
    color: "#FFC95C",
    fontSize: 20,
    fontWeight: "800",
  },
  overOverlay: {
    position: "absolute",
    top: 0, left: 0, right: 0, bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(11,9,18,0.72)",
  },
  overText: { color: colors.text, fontSize: 20, fontWeight: "700" },
  restartBtn: {
    marginTop: spacing.md,
    borderRadius: radii.lg,
    backgroundColor: colors.primary,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
  },
  restartText: { color: colors.primaryText, fontWeight: "700" },
  buttonText: {
    color: colors.primaryText,
    ...typography.bodyStrong,
  },
});
