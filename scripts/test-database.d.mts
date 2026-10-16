/** Types of test-database.mjs (used by vitest.config.ts and the e2e harness). */
export declare const TEST_CONTAINER_URL: string
export declare function configuredTestDatabaseUrl(): string | undefined
export declare function testDatabaseUrl(): string
export declare function ensureTestDatabase(): void
