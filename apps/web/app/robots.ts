import type { MetadataRoute } from "next";

const SITE_URL = "https://herlink.wer930821.workers.dev";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin", "/api", "/session", "/chats", "/contacts", "/mailbox", "/waiting", "/collection"],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
