import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Actor } from '../../../../../kernel/actor.ts'
import { memoryBreakers, throughBreaker, useBreakers } from '../../../../../kernel/breaker.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { listOutsideServices, retryOutsideService } from '../../../../../modules/operations/health/server/outside-services.ts'

/*
 * The outside services SHADE stopped calling (decision 0018 point 13.10): the breakers that are not closed, for whoever may
 * read the modules' health, and "Try now" for admins, audited.
 */

const failing = () => Promise.resolve(new Response('', { status: 503 }))
const admin: Actor = { id: '00000000-0000-0000-0000-000000000000', role: 'admin', name: 'Ann' }
const editor: Actor = { id: '00000000-0000-0000-0000-000000000001', role: 'editor', name: 'Eve' }

describe('outside services (decision 0018 point 13)', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
    useBreakers(memoryBreakers())
  })
  afterEach(async () => {
    useBreakers(null)
    await test.drop()
  })
  const ctx = (actor: Actor | null = admin): ServiceContext => ({ db: test.db, actor, via: 'admin' } as ServiceContext)

  it('lists the services SHADE stopped calling, with who calls them and the last failure only', async () => {
    expect(await listOutsideServices(ctx())).toEqual([])
    for (let i = 0; i < 5; i++) await throughBreaker('package:shop', 'https://api.example.com/orders?token=secret', failing, { timeoutMs: 10_000 })
    const [service, ...rest] = await listOutsideServices(ctx())
    expect(rest).toEqual([])
    expect(service).toMatchObject({ key: 'package:shop:api.example.com', owner: 'package:shop', host: 'api.example.com', state: 'open', lastFailure: '503' })
    expect(Date.parse(service!.retryAt)).toBeGreaterThan(Date.parse(service!.since))
    expect(JSON.stringify(service)).not.toContain('secret')
    await expect(listOutsideServices(ctx(editor))).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('lets an admin try one now: the next call is its probe, and it is audited', async () => {
    for (let i = 0; i < 5; i++) await throughBreaker('email', 'https://smtp.example.org', failing, { timeoutMs: 10_000 })
    await expect(retryOutsideService(ctx(editor), { key: 'email:smtp.example.org' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Announced, so every container forgets the breaker it saw open and asks again (decision 0018 point 13.10).
    const published: unknown[] = []
    const announcing = { ...ctx(), messages: { publish: async (channel: string, message: unknown) => void published.push([channel, message]) } } as unknown as ServiceContext
    const after = await retryOutsideService(announcing, { key: 'email:smtp.example.org' })
    expect(after).toMatchObject([{ key: 'email:smtp.example.org', state: 'half-open' }])
    expect(published).toEqual([['breakers', { kind: 'reset' }]])
    expect(await test.owner.select().from(tables.auditLog)).toMatchObject([{ action: 'breakers.reset', targetType: 'breaker', targetId: 'email:smtp.example.org', summary: 'Tried smtp.example.org again for email', actorName: 'Ann' }])
    // The probe answers: closed, and nothing left to try.
    await throughBreaker('email', 'https://smtp.example.org', () => Promise.resolve(new Response('{}')), { timeoutMs: 10_000 })
    expect(await listOutsideServices(ctx())).toEqual([])
    await expect(retryOutsideService(ctx(), { key: 'email:smtp.example.org' })).rejects.toMatchObject({ code: 'NOT_FOUND', key: 'health.outsideServices.errors.notOpen' })
  })
})
