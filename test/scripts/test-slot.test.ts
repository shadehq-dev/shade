import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { nameSuffix, portOffset, testSlot } from '../../scripts/test-slot.mjs'

/** A checkout whose `.git` is a folder (the repository's own) or a file (a worktree or submodule). */
function checkout(git: 'folder' | 'file'): string {
  const dir = mkdtempSync(join(tmpdir(), 'shade-slot-'))
  if (git === 'folder') mkdirSync(join(dir, '.git'))
  else writeFileSync(join(dir, '.git'), 'gitdir: elsewhere\n')
  return `${dir}/`
}

/** A folder of slot claims of its own, so the tests never claim this machine's slots. */
const claims = () => mkdtempSync(join(tmpdir(), 'shade-slots-'))

describe('the test slot', () => {
  it('is 0 for a repository\'s own checkout, so its ports and names stay as they were', () => {
    expect(testSlot({}, checkout('folder'), claims())).toBe(0)
    expect(portOffset(0)).toBe(0)
    expect(nameSuffix(0)).toBe('')
  })

  it('is 1 to 9 for a worktree, the same every time for the same path', () => {
    const dir = checkout('file')
    const slots = claims()
    const slot = testSlot({}, dir, slots)
    expect(slot).toBeGreaterThanOrEqual(1)
    expect(slot).toBeLessThanOrEqual(9)
    expect(testSlot({}, dir, slots)).toBe(slot)
  })

  it('never gives two worktrees the same slot: each holds its own, and fails loudly once all nine are held', () => {
    const slots = claims()
    const worktrees = Array.from({ length: 9 }, () => checkout('file'))
    const given = worktrees.map(dir => testSlot({}, dir, slots))
    expect(new Set(given).size).toBe(9)
    // Each keeps its slot, whatever order they ask in.
    expect(worktrees.toReversed().map(dir => testSlot({}, dir, slots))).toEqual(given.toReversed())
    expect(() => testSlot({}, checkout('file'), slots)).toThrow(/SHADE_TEST_SLOT/)
    // The explicit slot is still the override.
    expect(testSlot({ SHADE_TEST_SLOT: String(given[0]) }, checkout('file'), slots)).toBe(given[0])
  })

  it('frees the slot of a worktree that was removed', () => {
    const slots = claims()
    const gone = checkout('file')
    const slot = testSlot({}, gone, slots)
    rmSync(gone, { recursive: true })
    const others = Array.from({ length: 9 }, () => checkout('file'))
    expect(others.map(dir => testSlot({}, dir, slots))).toContain(slot)
    expect(readdirSync(slots)).toHaveLength(9)
  })

  it('follows SHADE_TEST_SLOT when it is set, and refuses anything but 0 to 9', () => {
    expect(testSlot({ SHADE_TEST_SLOT: '4' }, checkout('folder'), claims())).toBe(4)
    expect(testSlot({ SHADE_TEST_SLOT: '0' }, checkout('file'), claims())).toBe(0)
    expect(() => testSlot({ SHADE_TEST_SLOT: '10' })).toThrow(/0 to 9/)
    expect(() => testSlot({ SHADE_TEST_SLOT: 'x' })).toThrow(/0 to 9/)
  })

  it('moves ports by 100 and names by a suffix per slot', () => {
    expect(portOffset(3)).toBe(300)
    expect(nameSuffix(3)).toBe('_s3')
    expect(nameSuffix(3, '-')).toBe('-s3')
  })
})
