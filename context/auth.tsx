import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { Session, User } from "@supabase/supabase-js";
import { registerCurrentDevice } from "../lib/device";
import { ensureAnonymousPrincipal } from "../lib/recovery";
import { supabase } from "../lib/supabase";
import { disableNativePushToken, registerNativePushToken } from "../lib/native-push";

export interface Profile {
  id: string;
  display_name: string | null;
  birthday: string | null;
  city: string | null;
  bio: string | null;
  orientation: string | null;
  identity_label: string | null;
  relationship_goals: string[] | null;
  interests: string[] | null;
  verified: boolean;
  account_status: string;
  trust_score: number;
  onboarding_completed: boolean;
}

interface AuthContextType {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  loading: boolean;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  retryAuthRestore: () => Promise<void>;
  signInAnonymously: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const nativePushTokenRef = useRef<string | null>(null);
  const restorePromiseRef = useRef<Promise<void> | null>(null);
  const hydratedUserIdRef = useRef<string | null>(null);

  const fetchProfile = async (userId: string) => {
    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", userId)
        .single();

      if (error) {
        if (error.code === "PGRST116") {
          // Profile non-existent, user needs onboarding
          setProfile(null);
        } else {
          console.error("Error fetching profile:", error.message);
        }
      } else {
        setProfile(data as Profile);
      }
    } catch (err) {
      console.error("Profile fetch error:", err);
    }
  };

  const refreshProfile = async () => {
    if (user) {
      await fetchProfile(user.id);
    }
  };

  const hydrateSignedInUser = async (currentUser: User) => {
    // 推播 token 每次都要重新註冊，不能只跑第一次：接回身分後 auth id
    // 沒變、有效身分卻變了，舊的守門會直接 return，token 就永遠停在
    // 舊身分上，新身分（例如接回的煮月耳機）收不到推播。
    // Profile 與裝置註冊仍只跑第一次，token 則每次都重跑（RPC 本身
    // 是 ON CONFLICT 更新，同一支手機重跑不會產生重複筆數）。
    if (hydratedUserIdRef.current === currentUser.id) {
      await registerNativePushToken()
        .then((token) => {
          nativePushTokenRef.current = token;
        })
        .catch((error) => {
          console.warn("Native push token registration failed:", error);
        });
      return;
    }
    hydratedUserIdRef.current = currentUser.id;
    const results = await Promise.allSettled([
      fetchProfile(currentUser.id),
      registerCurrentDevice(),
      registerNativePushToken().then((token) => {
        nativePushTokenRef.current = token;
      }),
    ]);
    for (const [index, result] of results.entries()) {
      if (result.status === "rejected") {
        console.warn(["Profile", "Device", "Native push token"][index] + " registration failed:", result.reason);
      }
    }
    // Fresh anonymous users have no profiles row yet: without it, rename
    // RPCs update zero rows (name comes back null) and match RPCs resolve
    // no identity, so home shows "匿名使用者" and rename/match both fail.
    // Bootstrap here, like the web does, so a new anonymous identity works
    // on first launch and an existing broken one repairs itself on reopen.
    // Non-anonymous (email) accounts are never bootstrapped into anon.
    if ((currentUser as { is_anonymous?: boolean }).is_anonymous === true) {
      try {
        await ensureAnonymousPrincipal();
        await fetchProfile(currentUser.id);
      } catch (error) {
        console.warn("Anonymous bootstrap failed:", error);
      }
    }
  };

  const restoreAuth = async () => {
    if (restorePromiseRef.current) return restorePromiseRef.current;
    const task = (async () => {
      try {
        const { data: { session: currentSession } } = await supabase.auth.getSession();
        setSession(currentSession);
        setUser(currentSession?.user ?? null);
        // 開啟速度：session 一確定就先放行畫面（splash 不等網路），
        // profile／裝置登記／推播 token 註冊在背景跑、好了自己補上。
        // 首頁本來就是先顯示、資料後補，不需要等這幾支網路請求。
        setLoading(false);
        if (currentSession?.user) {
          void hydrateSignedInUser(currentSession.user).catch((error) => {
            console.warn("Auth hydrate failed; keeping the app recoverable:", error);
          });
        } else {
          hydratedUserIdRef.current = null;
          setProfile(null);
        }
      } catch (error) {
        console.warn("Auth restore failed; keeping the app recoverable:", error);
      } finally {
        setLoading(false);
      }
    })();
    restorePromiseRef.current = task;
    try {
      await task;
    } finally {
      restorePromiseRef.current = null;
    }
  };

  useEffect(() => {
    // 取得當前 Session
    void restoreAuth();

    // Supabase auto-refresh relies on JS timers, which Android suspends in
    // the background. Drive it from AppState (the documented RN setup) so
    // the access token is refreshed when the app returns to foreground
    // instead of silently expiring into a dead session.
    supabase.auth.startAutoRefresh();
    const appStateSubscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        supabase.auth.startAutoRefresh();
      } else {
        supabase.auth.stopAutoRefresh();
      }
    });

    // 監聽 Auth 狀態
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, currentSession) => {
        setSession(currentSession);
        setUser(currentSession?.user ?? null);
        if (currentSession?.user) {
          // Supabase requests inside the auth callback can block session refresh.
          setTimeout(() => { void hydrateSignedInUser(currentSession.user); }, 0);
        } else {
          setProfile(null);
        }
        setLoading(false);
      }
    );

    return () => {
      subscription.unsubscribe();
      appStateSubscription.remove();
      supabase.auth.stopAutoRefresh();
    };
  }, []);

  const signOut = async () => {
    setLoading(true);
    await disableNativePushToken(nativePushTokenRef.current).catch((error) => console.warn("Native push token cleanup failed", error));
    nativePushTokenRef.current = null;
    hydratedUserIdRef.current = null;
    await supabase.auth.signOut();
    setSession(null);
    setUser(null);
    setProfile(null);
    setLoading(false);
  };

  const signInAnonymously = async () => {
    const { error } = await supabase.auth.signInAnonymously();
    if (error) throw error;
  };

  const retryAuthRestore = async () => {
    await restoreAuth();
  };

  return (
    <AuthContext.Provider value={{ session, user, profile, loading, signOut, refreshProfile, retryAuthRestore, signInAnonymously }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
