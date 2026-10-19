import { toNodeTree } from '../../../blocks'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { BlockNode } from '../../../blocks/types'
import type { ServiceContext } from '../../../platform/context'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { builtinCollections, clearCollections, registerCollections } from '../../entries/shared'
import { createPage, getPage, publishPage, saveDraft } from '../../pages/server/pages'
import { createEntry, getEntry, saveEntry } from '../../entries/server/collections'
import { createUser } from '../../users/server/users'
import type { User } from '../../users/shared/auth'
import { listAiChanges, revertAiChange } from './ai-changes'

const spacer = (id: string, size = 'md'): BlockNode => ({ id, type: 'spacer', variant: 'space', props: { size } })

describe.skipIf(!TEST_DATABASE_URL)('AI changes', () => {
  let test: TestDatabase
  let ai: User

  beforeAll(() => {
    registerCollections(builtinCollections)
    registerCollectionActions(builtinCollections)
  })
  afterAll(() => {
    clearCollections()
    resetPermissions()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    ai = await createUser(admin(), { email: 'bot@example.com', name: 'Bot', role: 'ai' })
  })
  afterEach(async () => {
    await test.drop()
  })

  function context(actor: ServiceContext['actor']): ServiceContext {
    return {
      db: test.db,
      actor,
      via: 'admin',
      get storage(): never {
        throw new Error('unused')
      },
      deploy: { request: () => {}, flush: async () => {} },
      hooks: noopHooks
    }
  }
  const admin = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const asAi = () => context({ id: ai.id, role: 'ai', name: ai.name })

  it('lists AI-authored versions with the version before them, and reverts one as a new version', async () => {
    const page = await createPage(admin(), { title: 'Over ons', slug: 'over-ons', content: [spacer('a')] })
    const aiVersion = await saveDraft(asAi(), page.id, { content: [spacer('a', 'xl')], baseVersionId: page.draft!.id, note: 'Bigger space' })

    const pending = await listAiChanges(admin(), { pendingOnly: true })
    expect(pending.items).toMatchObject([{ versionId: aiVersion.id, collection: 'pages', entryId: page.id, title: 'Over ons', authorName: 'Bot', note: 'Bigger space', isLatest: true, previousVersionId: page.draft!.id }])

    await expect(revertAiChange(asAi(), aiVersion.id, { collection: 'pages' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const reverted = await revertAiChange(admin(), aiVersion.id, { collection: 'pages' })
    const after = await getPage(admin(), page.id)
    expect(after.draft!.content).toEqual(toNodeTree([spacer('a')]))
    expect(after.draft!.id).toBe(reverted.versionId)

    // Reviewed: no longer pending, still in the full list.
    expect((await listAiChanges(admin(), { pendingOnly: true })).items).toEqual([])
    expect((await listAiChanges(admin(), { pendingOnly: 'false' })).items).toMatchObject([{ versionId: aiVersion.id, isLatest: false }])
  })

  it('cannot revert a page the AI created', async () => {
    const page = await createPage(asAi(), { title: 'Van de AI', slug: 'van-de-ai' })
    const [change] = (await listAiChanges(admin(), {})).items
    expect(change).toMatchObject({ entryId: page.id, previousVersionId: null })
    await expect(revertAiChange(admin(), change!.versionId, { collection: 'pages' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(revertAiChange(admin(), '00000000-0000-4000-8000-000000000000', { collection: 'pages' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('lists AI changes to entries of other collections too, and reverts them (decision 23)', async () => {
    const post = await createEntry(asAi(), 'posts', { data: { title: 'Nieuw bericht', slug: 'nieuw-bericht' } })
    const person = await saveEntry(admin(), 'posts', post.id, { data: { ...post.data, title: 'Nieuw bericht (nagekeken)' }, baseVersionId: post.meta.latestVersionId })
    const aiEdit = await saveEntry(asAi(), 'posts', post.id, { data: { ...person.data, title: 'Door de AI herschreven' }, baseVersionId: person.meta.latestVersionId })

    const changes = (await listAiChanges(admin(), { collection: 'posts' })).items
    expect(changes).toMatchObject([
      { collection: 'posts', entryId: post.id, title: 'Door de AI herschreven', isLatest: true, previousVersionId: person.meta.latestVersionId },
      { collection: 'posts', entryId: post.id, isLatest: false, previousVersionId: null }
    ])
    await revertAiChange(admin(), aiEdit.meta.latestVersionId!, { collection: 'posts' })
    expect((await getEntry(admin(), 'posts', post.id)).data.title).toBe('Nieuw bericht (nagekeken)')
  })

  it('treats a published AI change as reviewed', async () => {
    const page = await createPage(admin(), { title: 'Over ons', slug: 'over-ons', content: [spacer('a')] })
    const aiVersion = await saveDraft(asAi(), page.id, { content: [spacer('a', 'xl')], baseVersionId: page.draft!.id })
    await publishPage(admin(), page.id, { versionId: aiVersion.id })
    expect((await listAiChanges(admin(), { pendingOnly: true })).items).toEqual([])
    expect((await listAiChanges(admin(), {})).items).toMatchObject([{ versionId: aiVersion.id, isLatest: true, isPublished: true }])
  })
})
