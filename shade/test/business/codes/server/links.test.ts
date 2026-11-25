import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { asPlugin, withDb, type ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { setPluginSwitch } from '../../../../kernel/plugins/switch.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import '../../../../features/content-delivery/server/frontends.ts'
import { issueLink, registerLinkPurpose, unregisterLinkPurposes, useLink, viewLink } from '../../../../business/codes/server/links.ts'
import type { LinkView } from '../../../../business/codes/shared/codes.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

describe('signed links served by SHADE (decision 0055 point 7.8)', () => {
  let test: TestDatabase
  let done: string[]

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    done = []
    for (const table of [tables.codes, tables.frontends, tables.providerSettings]) await test.db.delete(table)
    setPluginSwitch(['bookings'], ['bookings'])
    // A plugin's purpose, as its manifest part `links` registers it: words as data, and the change with the link's use.
    registerLinkPurpose('bookings', 'booking-cancel', {
      view: async (_ctx, link): Promise<LinkView> => link.left
        ? { status: 'open', language: 'en', title: 'Cancel booking', text: [`Cancel ${link.subject}?`], action: { button: 'Cancel', choose: { legend: 'Why', options: [{ value: 'ill', label: 'Ill' }] } } }
        : { status: 'closed', language: 'en', title: 'Cancel booking', text: ['Cancelled already.'] },
      redeem: async (ctx, link): Promise<LinkView> => {
        const used = await ctx.db.transaction(async tx => link.use(withDb(ctx, tx)))
        if (used) done.push(`${link.subject}:${link.choice ?? ''}`)
        return { status: 'closed', language: 'en', title: 'Cancel booking', text: [used ? 'Cancelled.' : 'Cancelled already.'] }
      }
    })
  })
  afterEach(() => {
    unregisterLinkPurposes('bookings')
    setPluginSwitch([], [])
  })

  const base = (): ServiceContext => ({
    db: test.db,
    log,
    trace,
    vault: createVault('a-test-secret-that-is-long-enough-to-use', 'shade:plugin-settings'),
    apiUrl: 'https://api.example.org',
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'System' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }
  })
  const plugin = () => asPlugin(base(), 'bookings')
  const HOUR = 60 * 60_000

  it('issues a link only for a declared purpose, landing on SHADE\'s page or on a frontend\'s links page', async () => {
    await expect(issueLink(plugin(), { purpose: 'nothing', subject: 'b1', expiresInMs: HOUR })).rejects.toThrow(/declare it/)
    const { token, url } = await issueLink(plugin(), { purpose: 'booking-cancel', subject: 'b1', expiresInMs: HOUR })
    expect(url).toBe(`https://api.example.org/api/v1/account/links?owner=bookings&purpose=booking-cancel&token=${token}`)

    await test.db.insert(tables.frontends).values([{ name: 'B shop', origin: 'https://shop.example.org', linksPath: '/links' }, { name: 'A app', origin: 'https://app.example.org', linksPath: '/l' }])
    const again = await issueLink(plugin(), { purpose: 'booking-cancel', subject: 'b1', expiresInMs: HOUR })
    expect(again.url).toBe(`https://app.example.org/l?owner=bookings&purpose=booking-cancel&token=${again.token}`)
  })

  it('shows the owner\'s view, uses the link once with the owner\'s change, and answers anything else alike', async () => {
    const { token } = await issueLink(plugin(), { purpose: 'booking-cancel', subject: 'b1', expiresInMs: HOUR })
    const link = { owner: 'bookings', purpose: 'booking-cancel', token }
    expect(await viewLink(base(), link)).toMatchObject({ status: 'open', text: ['Cancel b1?'], action: { button: 'Cancel' } })
    expect(await useLink(base(), { ...link, choice: 'ill' })).toMatchObject({ status: 'closed', text: ['Cancelled.'] })
    expect(done).toEqual(['b1:ill'])
    // Used up: the owner says so; used again: nothing changes.
    expect(await viewLink(base(), link)).toMatchObject({ status: 'closed', text: ['Cancelled already.'] })
    expect(await useLink(base(), link)).toMatchObject({ text: ['Cancelled already.'] })
    expect(done).toEqual(['b1:ill'])

    const invalid = { status: 'invalid', language: 'nl', title: 'Deze link werkt niet' }
    // A wrong token, another owner or purpose, a plugin that is off: the same answer, in the site's language.
    expect(await viewLink(base(), { ...link, token: 'wrong' })).toMatchObject(invalid)
    expect(await viewLink(base(), { ...link, owner: 'other' })).toMatchObject(invalid)
    expect(await viewLink(base(), { ...link, purpose: 'booking-move' })).toMatchObject(invalid)
    const fresh = await issueLink(plugin(), { purpose: 'booking-cancel', subject: 'b2', expiresInMs: HOUR })
    setPluginSwitch(['bookings'], [])
    expect(await useLink(base(), { ...link, token: fresh.token })).toMatchObject(invalid)
    expect(done).toEqual(['b1:ill'])
  })
})
