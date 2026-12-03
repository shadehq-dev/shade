import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { findMediaUsers, hasContent, referenceSources, registerContentCheck, registerMediaUsers, type MediaUser } from '../../../../features/references/server/references.ts'

const db = {} as DbOrTx
const user = (collection: string, id: string): MediaUser => ({ collection, id, title: id, in: ['latest'], locations: ['image'] })

describe('references (decision 0003)', () => {
  it('gathers every answer, and a name registered again replaces its answer', async () => {
    registerMediaUsers('test-a', async (_db, id) => id === 'm1' ? [user('posts', 'p1')] : [])
    registerMediaUsers('test-b', async () => [user('team', 't1')])
    expect(await findMediaUsers({ db }, 'm1')).toEqual(expect.arrayContaining([user('posts', 'p1'), user('team', 't1')]))
    registerMediaUsers('test-b', async () => [])
    expect(await findMediaUsers({ db }, 'm2')).not.toContainEqual(user('team', 't1'))
  })

  it('finds content when any check does', async () => {
    registerContentCheck('test-empty', async () => false)
    const before = await hasContent({ db })
    registerContentCheck('test-full', async () => true)
    expect(await hasContent({ db })).toBe(true)
    registerContentCheck('test-full', async () => before)
  })

  it('has the answers of the entries part once SHADE has loaded', async () => {
    await import('../../../../exports/core.ts')
    expect(referenceSources()).toMatchObject({ mediaUsers: expect.arrayContaining(['entries']), contentChecks: expect.arrayContaining(['entries']) })
    // Loading all of core takes seconds when other test runs share the machine (test slots, platform plan step 0).
  }, 30_000)
})
