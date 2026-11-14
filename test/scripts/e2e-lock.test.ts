import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { acquireE2eLock, type E2eLockOwner, heldByParent, LOCK_HELD } from '../../scripts/e2e-lock.mjs'

const lockFile = () => join(mkdtempSync(join(tmpdir(), 'shade-e2e-lock-')), 'e2e.lock')
const owner = (pid: number, checkout = 'C:/wt-other/shade/e2e'): E2eLockOwner => ({ pid, checkout, startedAt: '2026-11-13T20:00:00.000Z', command: 'playwright test' })
/** The id of a process that has ended. */
const endedPid = () => spawnSync(process.execPath, ['-e', '']).pid!

describe('the browser tests\' lock', () => {
  it('is taken when free, records who holds it, and is let go', async () => {
    const file = lockFile()
    const release = await acquireE2eLock({ file, owner: owner(process.pid, 'C:/wt-t1/shade/e2e'), onWait: () => expect.fail('nothing holds it') })
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(owner(process.pid, 'C:/wt-t1/shade/e2e'))
    release()
    expect(existsSync(file)).toBe(false)
  })

  it('waits while a running process holds it, saying who, and takes it once that one lets go', async () => {
    const file = lockFile()
    const releaseFirst = await acquireE2eLock({ file, owner: owner(process.pid) })
    const waitedFor: E2eLockOwner[] = []
    let taken = false
    const second = acquireE2eLock({ file, owner: { ...owner(process.pid, 'C:/wt-t1/shade/e2e'), startedAt: '2026-11-13T21:00:00.000Z' }, pollMs: 10, onWait: holder => waitedFor.push(holder) })
      .then((release) => {
        taken = true
        return release
      })
    await expect.poll(() => waitedFor).toEqual([owner(process.pid)])
    expect(taken).toBe(false)
    releaseFirst()
    const releaseSecond = await second
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ checkout: 'C:/wt-t1/shade/e2e' })
    // Letting go twice, or after another took it, never removes someone else's lock.
    releaseFirst()
    expect(existsSync(file)).toBe(true)
    releaseSecond()
    expect(existsSync(file)).toBe(false)
  })

  it('removes a lock whose process has ended, and one that cannot be read', async () => {
    const file = lockFile()
    writeFileSync(file, JSON.stringify(owner(endedPid())))
    const release = await acquireE2eLock({ file, owner: owner(process.pid, 'C:/wt-t1/shade/e2e'), onWait: () => expect.fail('the lock was stale') })
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ pid: process.pid })
    release()
    writeFileSync(file, '')
    ;(await acquireE2eLock({ file, owner: owner(process.pid), onWait: () => expect.fail('the lock was unreadable') }))()
  })

  it('gives up after the longest wait, naming the holder', async () => {
    const file = lockFile()
    await acquireE2eLock({ file, owner: owner(process.pid) })
    await expect(acquireE2eLock({ file, owner: owner(process.pid, 'C:/wt-t1/shade/e2e'), pollMs: 5, maxWaitMs: 30, onWait: () => {} }))
      .rejects.toThrow(new RegExp(`process ${process.pid}.*wt-other`))
  })
})

describe('a check run under a lock its parent holds (scripts/locked.mjs)', () => {
  it('counts as held only while the lock names that parent', async () => {
    const file = lockFile()
    expect(heldByParent({ [LOCK_HELD]: String(process.pid) }, file)).toBe(false)
    const release = await acquireE2eLock({ file, owner: owner(process.pid) })
    expect(heldByParent({ [LOCK_HELD]: String(process.pid) }, file)).toBe(true)
    expect(heldByParent({ [LOCK_HELD]: String(endedPid()) }, file)).toBe(false)
    expect(heldByParent({}, file)).toBe(false)
    expect(heldByParent({ [LOCK_HELD]: 'yes' }, file)).toBe(false)
    release()
    expect(heldByParent({ [LOCK_HELD]: String(process.pid) }, file)).toBe(false)
  })
})
