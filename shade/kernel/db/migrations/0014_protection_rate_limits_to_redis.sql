-- Rate-limit counters move to Redis (decision 0003 point 3; plugin platform design §4.3, §7.1 item 13): every limit
-- counts on the counters port, keyed under REDIS_PREFIX, and expires with its window, so the Postgres counters go.
-- Nothing is copied: a counter lives minutes, and nothing is live yet (decision 0002 point 6), so one migration
-- without a release that keeps both. The retention kind `request-protection` keeps only the idempotency keys.
DROP TABLE "rate_limits" CASCADE;
