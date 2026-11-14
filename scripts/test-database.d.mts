/** Types of test-database.mjs (used by vitest.config.ts and the e2e harness). */
export declare const TEST_CONTAINER_URL: string
/** SHADE_TEST_DATABASE_URL from `env`, else from the checkout's .env. */
export declare function configuredTestDatabaseUrl(env?: Record<string, string | undefined>, checkout?: string): string | undefined
export declare function testDatabaseUrl(env?: Record<string, string | undefined>, checkout?: string): string
export declare function ensureTestDatabase(env?: Record<string, string | undefined>, checkout?: string): void
