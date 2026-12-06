import { supabase } from "./supabase";

// A stored session can be dead server-side (refresh token revoked or reused,
// storage save lost when the OS kills the app) while getSession() still
// returns it. Every RPC then runs unauthenticated: Postgres answers
// "permission denied for function ..." (anon has no EXECUTE) or the RPC
// raises "Authentication required." (identity resolves to null). The UI
// shows a generic network error and the user is stuck until app data is
// cleared. These helpers detect that state and repair the session in place.

function summarizeError(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const { message, details, hint, code, status } = error as {
      message?: unknown;
      details?: unknown;
      hint?: unknown;
      code?: unknown;
      status?: unknown;
    };
    return [message, details, hint, code, status]
      .filter((part) => part !== undefined && part !== null && String(part).length > 0)
      .map((part) => String(part))
      .join(" ");
  }
  return "";
}

export function isAuthSessionError(error: unknown): boolean {
  const summary = summarizeError(error);
  if (!summary) return false;
  return /permission denied for function|Authentication required|JWT|invalid_grant|refresh[_ ]token|not authenticated|session.*(expired|invalid|missing)|401/i.test(
    summary
  );
}

let repairInFlight: Promise<boolean> | null = null;

/**
 * Try to make the current session usable again.
 * 1. Refresh the existing session (preserves identity).
 * 2. If refresh fails and the principal is anonymous (or there is none),
 *    clear the dead local session and sign in anonymously again.
 * Non-anonymous accounts are never silently replaced with an anonymous one.
 * Returns true when a (possibly new) session is in place.
 */
export async function repairAuthSession(): Promise<boolean> {
  if (repairInFlight) return repairInFlight;
  repairInFlight = (async () => {
    try {
      const { data, error } = await supabase.auth.refreshSession();
      if (!error && data.session) return true;

      const { data: sessionData } = await supabase.auth.getSession();
      const user = sessionData.session?.user ?? null;
      if (user && (user as { is_anonymous?: boolean }).is_anonymous !== true) {
        return false;
      }

      await supabase.auth.signOut({ scope: "local" }).catch(() => {});
      const { data: signedIn, error: signInError } =
        await supabase.auth.signInAnonymously();
      return !signInError && Boolean(signedIn.session);
    } catch {
      return false;
    } finally {
      repairInFlight = null;
    }
  })();
  return repairInFlight;
}
