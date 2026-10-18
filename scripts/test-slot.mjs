// Which slot of test ports and database names this checkout uses, so checkouts (git worktrees, the workspace's
// submodule) can run their tests side by side on one machine (platform plan, step 0). Slot 0 is the repository's own
// checkout and keeps the ports and names as they always were; slot n moves every test port up by n × 100 and adds
// `_s<n>` to the databases, templates and containers the tests make.
import { createHash } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

/**
 * SHADE_TEST_SLOT (0–9) when it is set; else 0 for a repository's own checkout (`.git` is a folder) and 1–9 from a
 * hash of the path for a worktree or submodule (`.git` is a file). Two worktrees can hash to the same slot: set
 * SHADE_TEST_SLOT explicitly when running several at once.
 */
export function testSlot(env = process.env, checkout = root) {
  const set = env.SHADE_TEST_SLOT
  if (set !== undefined && set !== '') {
    const slot = Number(set)
    if (!Number.isInteger(slot) || slot < 0 || slot > 9) throw new Error(`SHADE_TEST_SLOT must be 0 to 9, not "${set}"`)
    return slot
  }
  const git = `${checkout}.git`
  if (!existsSync(git) || statSync(git).isDirectory()) return 0
  return 1 + (createHash('sha256').update(checkout).digest().readUInt32BE(0) % 9)
}

/** How far the slot moves a test port. */
export const portOffset = (slot = testSlot()) => slot * 100

/** What the slot adds to a database, template or container name (`_s3`; nothing for slot 0). */
export const nameSuffix = (slot = testSlot(), separator = '_') => slot ? `${separator}s${slot}` : ''
