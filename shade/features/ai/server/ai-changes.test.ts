import '../../../blocks'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { BlockNode } from '../../../blocks/types'
import type { ServiceContext } from '../../../platform/context'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { builtinCollections, clearCollections, registerCollections } from '../../entries/shared'
import { createPage, getPage, saveDraft } from '../../pages/server/pages'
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
    expect(pending.items).toMatchObject([{ versionId: aiVersion.id, pageId: page.id, pageTitle: 'Over ons', authorName: 'Bot', note: 'Bigger space', isLatest: true, previousVersionId: page.draft!.id }])

    await expect(revertAiChange(asAi(), aiVersion.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const reverted = await revertAiChange(admin(), aiVersion.id)
    expect(reverted.content).toEqual([spacer('a')])
    expect((await getPage(admin(), page.id)).draft!.id).toBe(reverted.id)

    // Reviewed: no longer pending, still in the full list.
    expect((await listAiChanges(admin(), { pendingOnly: true })).items).toEqual([])
    expect((await listAiChanges(admin(), { pendingOnly: 'false' })).items).toMatchObject([{ versionId: aiVersion.id, isLatest: false }])
  })

  it('cannot revert a page the AI created', async () => {
    const page = await createPage(asAi(), { title: 'Van de AI', slug: 'van-de-ai' })
    const [change] = (await listAiChanges(admin(), {})).items
    expect(change).toMatchObject({ pageId: page.id, previousVersionId: null })
    await expect(revertAiChange(admin(), change!.versionId)).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(revertAiChange(admin(), '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
