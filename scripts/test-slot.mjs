// Which slot of test ports and database names this checkout uses, so checkouts (git worktrees, the workspace's
// submodule) can run their tests side by side on one machine (platform plan, step 0). Slot 0 is the repository's own
// checkout and keeps the ports and names as they always were; slot n moves every test port up by n × 100 and adds
// `_s<n>` to the databases, templates and containers the tests make.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

/** Where this machine's worktrees hold their slots: a file per slot (`1` to `9`) holding the checkout's path. */
const CLAIMS = join(tmpdir(), 'shade-test-slots')

/**
 * SHADE_TEST_SLOT (0–9) when it is set; else 0 for a repository's own checkout (`.git` is a folder) and 1–9 for a
 * worktree or submodule (`.git` is a file). A worktree holds its slot in `claims` (the machine's temporary folder): the
 * one a hash of its path picks, else the next free one, so two checkouts never share one. The slot of a checkout whose
 * folder is gone is free again; with all nine held this fails, asking for SHADE_TEST_SLOT, which is never checked
 * against the claims.
 */
export function testSlot(env = process.env, checkout = root, claims = CLAIMS) {
  const set = env.SHADE_TEST_SLOT
  if (set !== undefined && set !== '') {
    const slot = Number(set)
    if (!Number.isInteger(slot) || slot < 0 || slot > 9) throw new Error(`SHADE_TEST_SLOT must be 0 to 9, not "${set}"`)
    return slot
  }
  const git = `${checkout}.git`
  if (!existsSync(git) || statSync(git).isDirectory()) return 0
  return claimSlot(checkout, claims)
}

/** Who holds `slot` in `claims`: a checkout's path, or undefined when it is free. */
function holderOf(claims, slot) {
  try {
    return readFileSync(join(claims, String(slot)), 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
}

/** The slot `checkout` holds, else the first free one from its hash on, claimed by creating its file (never two). */
function claimSlot(checkout, claims) {
  mkdirSync(claims, { recursive: true })
  const slots = [1, 2, 3, 4, 5, 6, 7, 8, 9]
  const held = slots.find(slot => holderOf(claims, slot) === checkout)
  if (held !== undefined) return held
  const first = createHash('sha256').update(checkout).digest().readUInt32BE(0) % 9
  for (const slot of [...slots.slice(first), ...slots.slice(0, first)]) {
    const file = join(claims, String(slot))
    const holder = holderOf(claims, slot)
    // A worktree that was removed (or an empty file left by a claim cut short) frees its slot.
    if (holder !== undefined && (holder === '' || !existsSync(holder))) rmSync(file, { force: true })
    try {
      writeFileSync(file, checkout, { flag: 'wx' })
      return slot
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
  const holders = readdirSync(claims).map(slot => `  ${slot}: ${holderOf(claims, slot)}`).join('\n')
  throw new Error(`Every test slot (1 to 9) is held by another checkout:\n${holders}\nSet SHADE_TEST_SLOT to the slot to use, or remove the file of a checkout you no longer test from ${claims}.`)
}

/** How far the slot moves a test port. */
export const portOffset = (slot = testSlot()) => slot * 100

/** What the slot adds to a database, template or container name (`_s3`; nothing for slot 0). */
export const nameSuffix = (slot = testSlot(), separator = '_') => slot ? `${separator}s${slot}` : ''
