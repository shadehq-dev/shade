-- The purge targets' CDN id (decision 0017 point 11.9, batch C11, 17 November 2026): `zone_id` held Cloudflare's zone
-- only; with the Fastly and Netlify drivers it holds Fastly's service or Netlify's site too, so it is `cdn_id`.
ALTER TABLE "purge_targets" RENAME COLUMN "zone_id" TO "cdn_id";