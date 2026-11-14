/** SHADE_TEST_WORKERS when it is set, else half of `cores` (at least one) (test-workers.mjs). */
export function testWorkers(env?: Record<string, string | undefined>, cores?: number): number
