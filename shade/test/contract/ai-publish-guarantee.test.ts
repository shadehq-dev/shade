// Decision 0049 point 3 (batch E0): what the AI writes is a draft, and a person publishes it. Every way to "published" in
// core is tried by the AI and by tokens, and by a person after: a direct publish and `publishMany`, which a plugin's
// releases, schedules and review approvals publish through (their own refusals are tested in the editorial plugin).
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPage, getPage, loadEntryProbe, PAGES, publishPage, resetEntryProbe } from '../testing/fixtures/plugins/entry-probe/testing.ts'
import type { ServiceContext } from '../../kernel/context.ts'
import type { Actor } from '../../kernel/actor.ts'
import { createTestDatabase, type TestDatabase } from '../../kernel/db/testing.ts'
import { dataTokenActions, decide } from '../../kernel/permissions.ts'
import { log } from '../../kernel/log.ts'
import { trace } from '../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../features/audit/server/audit.ts'
import { createTeamMember } from '../../features/team/server/team.ts'
import type { TeamMember } from '../../features/team/shared/auth.ts'
import { precheckPublish, publishEntryPrechecked } from '../../features/entries/server/collections.ts'
import { publishMany } from '../../features/entries/server/publish-many.ts'
import { runQueuedJobs } from '../../features/queue/server/index.ts'

describe('the AI never publishes, and no token does for it (decision 0049 point 3)', () => {
  let test: TestDatabase
  let bot: TeamMember
  let rita: TeamMember
  let draftId: string

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
    bot = await createTeamMember(system(), { email: 'bot@example.test', name: 'Bot', role: 'ai' })
    rita = await createTeamMember(system(), { email: 'rita@example.test', name: 'Rita', role: 'editor', password: 'a-long-enough-password' })
    draftId = (await createPage(as(bot), { title: 'Written by the AI', slug: 'written-by-ai' })).id
  })
  afterEach(async () => {
    await test.drop()
  })

  function context(actor: Actor): ServiceContext {
    return {
      db: test.db,
      log,
      trace,
      actor,
      via: 'admin',
      get files(): never {
        throw new Error('unused')
      },
      rebuild: { request: () => {}, flush: async () => {} }
    }
  }
  function system() {
    return context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  }
  const as = (member: TeamMember, token?: Actor['token']) => context({ id: member.id, role: member.role, name: member.name, ...(token ? { token } : {}) })
  const stillDraft = async () => expect(await getPage(system(), draftId)).toMatchObject({ status: 'draft', publishedVersionId: null })

  /** Every holder that is the AI or a token that holds no publishing of its own, with what it would need to publish. */
  const publishable = [`collections.${PAGES}.publish`]
  const aiHolders = (): [string, ServiceContext][] => [
    ['the ai role', as(bot)],
    ['its MCP token', as(bot, { kind: 'mcp', actions: [] })],
    ['its data token with write', as(bot, { kind: 'data', actions: dataTokenActions({ [PAGES]: 'write' }) })],
    ['its automation token with every publishing action', as(bot, { kind: 'automation', actions: publishable })]
  ]
  const tokenHolders = (): [string, ServiceContext][] => [
    ['a read token', as(rita, { kind: 'read', actions: [] })],
    ['a build token', as(rita, { kind: 'build', actions: [] })],
    ['a data token that only reads', as(rita, { kind: 'data', actions: dataTokenActions({ [PAGES]: 'read' }) })],
    ['an automation token without publishing', as(rita, { kind: 'automation', actions: ['content.read'] })]
  ]

  it('keeps publishing from the AI by the ceiling, not only by what its role is granted', () => {
    // Whatever the grants become, the `never-ai` class refuses: the AI's own role and each token of its member.
    for (const [, ctx] of aiHolders()) {
      for (const action of publishable) expect(decide(ctx.actor!, action)).toEqual({ allowed: false, reason: 'ceiling', class: 'never-ai' })
    }
  })

  it('refuses a direct publish to the AI and to every token it has', async () => {
    for (const [, ctx] of [...aiHolders(), ...tokenHolders()]) {
      await expect(publishPage(ctx, draftId, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(precheckPublish(ctx, PAGES, draftId, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(publishEntryPrechecked(ctx, PAGES, draftId, {}, null)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
    await stillDraft()
  })

  it('refuses a batch publish to the AI and to every token it has', async () => {
    for (const [, ctx] of [...aiHolders(), ...tokenHolders()]) {
      await expect(publishMany(ctx, [{ key: 'draft', collection: PAGES, id: draftId, action: 'publish' }])).rejects.toMatchObject({ code: 'VALIDATION', key: 'entries.errors.nothingPublished' })
    }
    await stillDraft()
  })

  it('lets a person publish what the AI wrote, by each way: directly and in a batch', async () => {
    const way = async (publish: (draft: string) => Promise<unknown>) => {
      const draft = (await createPage(as(bot), { title: `Draft ${Math.random()}`, slug: `draft-${Math.random().toString(36).slice(2, 8)}` })).id
      expect(await getPage(system(), draft)).toMatchObject({ status: 'draft' })
      await publish(draft)
      expect(await getPage(system(), draft)).toMatchObject({ status: 'published' })
    }

    await way(draft => publishPage(as(rita), draft, {}))
    await way(draft => publishMany(as(rita), [{ key: 'draft', collection: PAGES, id: draft, action: 'publish' }]))
    // A person's own token with the right action is that person publishing: it holds what both the person and the token do.
    await way(draft => publishPage(as(rita, { kind: 'data', actions: dataTokenActions({ [PAGES]: 'write' }) }), draft, {}))
    await runQueuedJobs(system())
  })
})
