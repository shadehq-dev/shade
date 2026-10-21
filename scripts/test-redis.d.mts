/** Types of test-redis.mjs (used by vitest.config.ts, the Redis driver's test and the e2e harness). */
export declare const TEST_REDIS_CONTAINER_URL: string
export declare function configuredTestRedisUrl(): string | undefined
export declare function testRedisUrl(slot?: number): string
export declare function ensureTestRedis(): void
