import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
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

describe('the test slot', () => {
  it('is 0 for a repository\'s own checkout, so its ports and names stay as they were', () => {
    expect(testSlot({}, checkout('folder'))).toBe(0)
    expect(portOffset(0)).toBe(0)
    expect(nameSuffix(0)).toBe('')
  })

  it('is 1 to 9 for a worktree, the same every time for the same path', () => {
    const dir = checkout('file')
    const slot = testSlot({}, dir)
    expect(slot).toBeGreaterThanOrEqual(1)
    expect(slot).toBeLessThanOrEqual(9)
    expect(testSlot({}, dir)).toBe(slot)
  })

  it('follows SHADE_TEST_SLOT when it is set, and refuses anything but 0 to 9', () => {
    expect(testSlot({ SHADE_TEST_SLOT: '4' }, checkout('folder'))).toBe(4)
    expect(testSlot({ SHADE_TEST_SLOT: '0' }, checkout('file'))).toBe(0)
    expect(() => testSlot({ SHADE_TEST_SLOT: '10' })).toThrow(/0 to 9/)
    expect(() => testSlot({ SHADE_TEST_SLOT: 'x' })).toThrow(/0 to 9/)
  })

  it('moves ports by 100 and names by a suffix per slot', () => {
    expect(portOffset(3)).toBe(300)
    expect(nameSuffix(3)).toBe('_s3')
    expect(nameSuffix(3, '-')).toBe('-s3')
  })
})
