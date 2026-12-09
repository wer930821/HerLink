import "./globals.css";
import "./home-guxing.css";
import type { Metadata, Viewport } from "next";
import { SiteChrome } from "../components/layout/SiteChrome";
import { SessionReadTracker } from "../components/chat/SessionReadTracker";
import { PwaUpdateManager } from "../components/PwaUpdateManager";
import { MigratedGuxingSessionGuard } from "../components/MigratedGuxingSessionGuard";

const SITE_URL = "https://herlink.wer930821.workers.dev";
const SITE_TITLE = "HerLink｜女同匿名聊天室・女生專屬隨機配對";
const SITE_DESCRIPTION =
  "HerLink 是給女生的匿名隨機聊天室：不用註冊、不用露臉，點開就能配對聊天。聊得來可以留聯絡人繼續聊，有檢舉、封鎖與禁詞過濾，半夜睡不著也能安心找人說說話。";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: SITE_TITLE,
    template: "%s｜HerLink 女同匿名聊天室",
  },
  description: SITE_DESCRIPTION,
  keywords: ["女同聊天室", "女同志聊天", "女生匿名聊天", "匿名隨機配對", "HerLink"],
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    locale: "zh_TW",
    url: SITE_URL,
    siteName: "HerLink",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [{ url: "/icons/icon-512.png", width: 512, height: 512, alt: "HerLink" }],
  },
  twitter: {
    card: "summary",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: ["/icons/icon-512.png"],
  },
  robots: {
    index: true,
    follow: true,
  },
  verification: {
    google: "r4XIoE64uULONd81wuHgwJ2GeLlHCLf2v-L-0LrHPvI",
  },
  manifest: "/manifest.webmanifest",
  icons: {
    icon: "/icons/icon-192.png",
    apple: "/icons/icon-192.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#100b18",
  viewportFit: "cover",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-Hant">
      <body>
        <PwaUpdateManager />
        <SessionReadTracker />
        <MigratedGuxingSessionGuard />
        <a className="skip-link" href="#main-content">
          跳到主要內容
        </a>
        <SiteChrome>
          <div className="shell">
            <div className="container" id="main-content">
              {children}
            </div>
          </div>
        </SiteChrome>
      </body>
    </html>
  );
}
