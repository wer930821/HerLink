import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import staticAssetsIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache";

// 公開頁面全部是預先產生的靜態頁、沒有 ISR revalidation，
// 用 Workers 靜態資產當 incremental cache：HTML 直接從邊緣資產送出，
// 不用每個請求都在 Worker 裡重新 render 一次（先前 x-nextjs-cache 永遠 MISS、
// 首字節要等約 0.9 秒）。動態路由（/session/[id]、/admin、/api）不受影響。
export default defineCloudflareConfig({
  incrementalCache: staticAssetsIncrementalCache,
});
