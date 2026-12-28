"use client";

export default function SessionError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main
      style={{
        minHeight: "100dvh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: "16px",
        padding: "24px",
        textAlign: "center",
        background: "linear-gradient(180deg, #eaf4ff 0%, #d7eaff 100%)",
        color: "#173a5e",
        fontFamily: "system-ui, -apple-system, 'Noto Sans TC', sans-serif",
      }}
    >
      <div style={{ fontSize: "44px" }} aria-hidden="true">
        ⭐
      </div>
      <h1 style={{ fontSize: "20px", margin: 0 }}>畫面出錯了</h1>
      <p style={{ margin: 0, lineHeight: 1.7, color: "#3d5a7a" }}>
        抱歉，聊天室畫面剛剛出了點問題。
        <br />
        按下面重新載入，通常就能回來，聊天紀錄不會消失。
      </p>
      <button
        type="button"
        onClick={() => {
          try {
            reset();
          } catch {
            window.location.reload();
          }
        }}
        style={{
          border: "none",
          borderRadius: "999px",
          padding: "12px 32px",
          fontSize: "16px",
          fontWeight: 600,
          background: "#4a90d9",
          color: "#ffffff",
          cursor: "pointer",
        }}
      >
        重新載入
      </button>
      <button
        type="button"
        onClick={() => window.location.reload()}
        style={{
          border: "none",
          background: "transparent",
          color: "#4a90d9",
          fontSize: "14px",
          cursor: "pointer",
          textDecoration: "underline",
        }}
      >
        還是沒反應？點這裡整頁重開
      </button>
    </main>
  );
}
