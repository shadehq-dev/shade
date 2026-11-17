import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TeamMember, TeamRole } from '../../../../features/team/shared/auth.ts'
import type { Action } from '../../../../kernel/actions.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { can, registerCollectionActions, resetPermissions, TOKEN_PRESETS, type TokenSurface } from '../../../../kernel/permissions.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createApiToken, createTeamMember, resolveApiToken, updateTeamMember } from '../../../../features/team/server/team.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/*
 * Tokens as their member's grants intersected with their own (decision 0050 point 5): every kind holds what its member
 * may now and what its own set allows, so a demoted member's tokens lose the right at the next request; each kind is a
 * preset of the surfaces it is accepted on.
 */

describe.skipIf(!TEST_DATABASE_URL)('tokens as their member\'s grants and their own (decision 0050 point 5)', () => {
  let test: TestDatabase

  beforeEach(async () => {
    test = await createTestDatabase()
    // Editors may only read notes; admins may do everything with them.
    registerCollectionActions([{ slug: 'notes', access: { editor: ['read'] } }] as never)
  })
  afterEach(async () => {
    resetPermissions()
    await test.drop()
  })

  const context = (actor: ServiceContext['actor']): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    get rebuild(): never {
      throw new Error('unused')
    }
  })
  const system = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const as = (member: TeamMember) => context({ id: member.id, role: member.role, name: member.name })
  const create = (email: string, role: TeamRole) => createTeamMember(system(), { email, name: email, role, password: 'a long enough password' })
  const inAMonth = () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()

  it('shrinks every kind of a demoted member\'s tokens at once', async () => {
    const ann = await create('ann@example.com', 'admin')
    await create('bo@example.com', 'admin')
    const read = await createApiToken(as(ann), { name: 'reads', kind: 'read' })
    const build = await createApiToken(as(ann), { name: 'builds', kind: 'build' })
    const data = await createApiToken(as(ann), { name: 'notes', kind: 'data', grants: { notes: 'write' } })
    const automation = await createApiToken(as(ann), { name: 'script', kind: 'automation', expiresAt: inAMonth(), actions: ['settings.update', 'media.read'] })
    const actor = async (raw: string, surface: TokenSurface) => {
      const resolved = await resolveApiToken(context(null), raw, surface)
      if (!resolved) throw new Error('the token did not resolve')
      return resolved
    }

    // As an admin's: each holds what its preset allows of the admin's rights.
    expect(can(await actor(read.raw, 'content'), 'audit.read')).toBe(true)
    expect(can(await actor(build.raw, 'content'), 'build.report')).toBe(true)
    expect(can(await actor(data.raw, 'data'), 'collections.notes.update' as Action)).toBe(true)
    expect(can(await actor(automation.raw, 'admin'), 'settings.update')).toBe(true)

    await updateTeamMember(system(), ann.id, { role: 'editor' })

    // Demoted: each loses what the member lost, at the next request, and keeps what both still allow.
    expect(can(await actor(read.raw, 'content'), 'audit.read')).toBe(false)
    expect(can(await actor(read.raw, 'content'), 'content.read')).toBe(true)
    expect(can(await actor(build.raw, 'content'), 'build.report')).toBe(true)
    expect(can(await actor(data.raw, 'data'), 'collections.notes.update' as Action)).toBe(false)
    expect(can(await actor(data.raw, 'data'), 'collections.notes.read' as Action)).toBe(true)
    expect(can(await actor(automation.raw, 'admin'), 'settings.update')).toBe(false)
    expect(can(await actor(automation.raw, 'admin'), 'media.read')).toBe(true)
  })

  it('accepts each kind on its own surfaces only', async () => {
    const ann = await create('ann@example.com', 'admin')
    // An AI account signs in with no password: its MCP token is how it acts.
    const bot = await createTeamMember(system(), { email: 'bot@example.com', name: 'Bot', role: 'ai' })
    const tokens = {
      read: await createApiToken(as(ann), { name: 'reads', kind: 'read' }),
      build: await createApiToken(as(ann), { name: 'builds', kind: 'build' }),
      data: await createApiToken(as(ann), { name: 'notes', kind: 'data', grants: { notes: 'read' } }),
      automation: await createApiToken(as(ann), { name: 'script', kind: 'automation', expiresAt: inAMonth(), actions: ['media.read'] }),
      mcp: await createApiToken(system(), { name: 'claude', kind: 'mcp', userId: bot.id })
    }
    for (const [kind, token] of Object.entries(tokens) as [keyof typeof tokens, { raw: string }][]) {
      for (const surface of ['content', 'data', 'admin', 'mcp'] as const) {
        const resolved = await resolveApiToken(context(null), token.raw, surface)
        expect(resolved !== null, `${kind} on ${surface}`).toBe(TOKEN_PRESETS[kind].surfaces.includes(surface))
        if (resolved) expect(resolved.token?.kind, `${kind} on ${surface}`).toBe(kind)
      }
    }
  })
})
