/**
 * SHADE_TEST_SLOT (0–9), else 0 for a repository's own checkout and 1–9 for a worktree or submodule, held in `claims`
 * so two checkouts never share one (test-slot.mjs).
 */
export function testSlot(env?: Record<string, string | undefined>, checkout?: string, claims?: string): number
/** How far the slot moves a test port (slot × 100). */
export function portOffset(slot?: number): number
/** What the slot adds to a database, template or container name (`_s3`; nothing for slot 0). */
export function nameSuffix(slot?: number, separator?: string): string
