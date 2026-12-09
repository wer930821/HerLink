import type { MetadataRoute } from "next";

const SITE_URL = "https://herlink.wer930821.workers.dev";

// 只列公開資訊頁；聊天室、聯絡人、後台等登入後頁面不進 sitemap。
export default function sitemap(): MetadataRoute.Sitemap {
  const paths = ["/", "/safety", "/support", "/privacy", "/terms", "/child-safety", "/delete-account"];
  return paths.map((path) => ({
    url: `${SITE_URL}${path === "/" ? "" : path}`,
    changeFrequency: path === "/" ? "weekly" : "monthly",
    priority: path === "/" ? 1 : 0.5,
  }));
}
