/** Types of test-redis.mjs (used by vitest.config.ts, the Redis driver's test and the e2e harness). */
export declare const TEST_REDIS_CONTAINER_URL: string
/** SHADE_TEST_REDIS_URL from `env`, else from the checkout's .env. */
export declare function configuredTestRedisUrl(env?: Record<string, string | undefined>, checkout?: string): string | undefined
export declare function testRedisUrl(slot?: number, env?: Record<string, string | undefined>, checkout?: string): string
export declare function ensureTestRedis(env?: Record<string, string | undefined>, checkout?: string): void
