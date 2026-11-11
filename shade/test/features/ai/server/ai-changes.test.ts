import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { PAGES, POSTS, createPage, getPage, loadEntryProbe, publishPage, resetEntryProbe, saveDraft } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createEntry, getEntry, saveEntry } from '../../../../features/entries/server/collections.ts'
import { createTeamMember } from '../../../../features/team/server/team.ts'
import type { TeamMember } from '../../../../features/team/shared/auth.ts'
import { listAiChanges, revertAiChange } from '../../../../features/ai/server/ai-changes.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/** A page's tree of one rule (`<hr>`), its id given; `size` names its class, so two sizes are two versions. */
const spacer = (id: string, size = 'md') => ({ version: 2, nodes: [{ id, type: 'element', tag: 'hr', attributes: { title: { kind: 'literal', value: { nl: size } } } }] })

describe.skipIf(!TEST_DATABASE_URL)('AI changes', () => {
  let test: TestDatabase
  let ai: TeamMember

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
    ai = await createTeamMember(admin(), { email: 'bot@example.com', name: 'Bot', role: 'ai' })
  })
  afterEach(async () => {
    await test.drop()
  })

  function context(actor: ServiceContext['actor']): ServiceContext {
    return {
      db: test.db,
      log,
      trace,
      actor,
      via: 'admin',
      get files(): never {
        throw new Error('unused')
      },
      rebuild: { request: () => {}, flush: async () => {} },
      hooks: noopHooks
    }
  }
  const admin = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const asAi = () => context({ id: ai.id, role: 'ai', name: ai.name })

  it('lists AI-authored versions with the version before them, and reverts one as a new version', async () => {
    const page = await createPage(admin(), { title: 'Over ons', slug: 'over-ons', content: spacer('a') })
    const aiVersion = await saveDraft(asAi(), page.id, { content: spacer('a', 'xl'), baseVersionId: page.draft!.id, note: 'Bigger space' })

    const pending = await listAiChanges(admin(), { pendingOnly: true })
    expect(pending.items).toMatchObject([{ versionId: aiVersion.id, collection: PAGES, entryId: page.id, title: 'Over ons', authorName: 'Bot', note: 'Bigger space', isLatest: true, previousVersionId: page.draft!.id }])

    await expect(revertAiChange(asAi(), aiVersion.id, { collection: PAGES })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const reverted = await revertAiChange(admin(), aiVersion.id, { collection: PAGES })
    const after = await getPage(admin(), page.id)
    expect(after.data.content).toEqual(spacer('a'))
    expect(after.draft!.id).toBe(reverted.versionId)

    // Reviewed: no longer pending, still in the full list.
    expect((await listAiChanges(admin(), { pendingOnly: true })).items).toEqual([])
    expect((await listAiChanges(admin(), { pendingOnly: 'false' })).items).toMatchObject([{ versionId: aiVersion.id, isLatest: false }])
  })

  it('cannot revert a page the AI created', async () => {
    const page = await createPage(asAi(), { title: 'Van de AI', slug: 'van-de-ai' })
    const [change] = (await listAiChanges(admin(), {})).items
    expect(change).toMatchObject({ entryId: page.id, previousVersionId: null })
    await expect(revertAiChange(admin(), change!.versionId, { collection: PAGES })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(revertAiChange(admin(), '00000000-0000-4000-8000-000000000000', { collection: PAGES })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('lists AI changes to entries of other collections too, and reverts them (decision 23)', async () => {
    const post = await createEntry(asAi(), POSTS, { data: { title: 'Nieuw bericht', slug: 'nieuw-bericht' } })
    const person = await saveEntry(admin(), POSTS, post.id, { data: { ...post.data, title: 'Nieuw bericht (nagekeken)' }, baseVersionId: post.meta.latestVersionId })
    const aiEdit = await saveEntry(asAi(), POSTS, post.id, { data: { ...person.data, title: 'Door de AI herschreven' }, baseVersionId: person.meta.latestVersionId })

    const changes = (await listAiChanges(admin(), { collection: POSTS })).items
    expect(changes).toMatchObject([
      { collection: POSTS, entryId: post.id, title: 'Door de AI herschreven', isLatest: true, previousVersionId: person.meta.latestVersionId },
      { collection: POSTS, entryId: post.id, isLatest: false, previousVersionId: null }
    ])
    await revertAiChange(admin(), aiEdit.meta.latestVersionId!, { collection: POSTS })
    expect((await getEntry(admin(), POSTS, post.id)).data.title).toBe('Nieuw bericht (nagekeken)')
  })

  it('treats a published AI change as reviewed', async () => {
    const page = await createPage(admin(), { title: 'Over ons', slug: 'over-ons', content: spacer('a') })
    const aiVersion = await saveDraft(asAi(), page.id, { content: spacer('a', 'xl'), baseVersionId: page.draft!.id })
    await publishPage(admin(), page.id, { versionId: aiVersion.id })
    expect((await listAiChanges(admin(), { pendingOnly: true })).items).toEqual([])
    expect((await listAiChanges(admin(), {})).items).toMatchObject([{ versionId: aiVersion.id, isLatest: true, isPublished: true }])
  })
})
