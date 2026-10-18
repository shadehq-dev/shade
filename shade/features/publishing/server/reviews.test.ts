import '../../../blocks'
// The ai part registers its pending changes with the review queue when it loads, as it does in the API.
import '../../ai/server/ai-changes'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { BlockNode } from '../../../blocks/types'
import type { ServiceContext } from '../../../platform/context'
import { pluginActor } from '../../../platform/actor'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { registerCollectionActions, resetPermissions, setCustomRoles } from '../../../platform/permissions'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { builtinCollections, clearCollections, registerCollections } from '../../entries/shared'
import { createPage, getPage, saveDraft } from '../../pages/server/pages'
import { createUser } from '../../users/server/users'
import type { User } from '../../users/shared/auth'
import { approveReview, countReviewQueue, getReviewQueue, listReviewRequests, sendBackReview, submitForReview, withdrawReview } from './reviews'

const hero = (id: string, headline: string): BlockNode => ({
  id,
  type: 'hero',
  variant: 'centered',
  props: { eyebrow: '', headline, subheadline: '', image: null, primaryLabel: '', primaryLink: null, secondaryLabel: '', secondaryLink: null }
})

describe.skipIf(!TEST_DATABASE_URL)('review workflows', () => {
  let test: TestDatabase
  let writer: User
  let reviewer: User
  let bot: User

  beforeAll(() => {
    registerCollections(builtinCollections)
    registerCollectionActions(builtinCollections)
    // A writer role: may edit pages, not publish them (decision 0036).
    setCustomRoles([{ key: 'writer', actions: ['site.read', 'collections.pages.read', 'collections.pages.create', 'collections.pages.update', 'media.read'] }])
  })
  afterAll(() => {
    clearCollections()
    resetPermissions()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await test.db.insert(tables.customRoles).values({ key: 'writer', name: 'Writer', actions: ['site.read', 'collections.pages.read', 'collections.pages.create', 'collections.pages.update', 'media.read'] })
    writer = await createUser(system(), { email: 'wendy@example.test', name: 'Wendy', role: 'editor', customRole: 'writer' })
    reviewer = await createUser(system(), { email: 'rita@example.test', name: 'Rita', role: 'editor' })
    bot = await createUser(system(), { email: 'bot@example.test', name: 'Bot', role: 'ai' })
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
  function system() {
    return context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  }
  const asWriter = () => context({ id: writer.id, role: 'editor', name: 'Wendy', customRole: 'writer' })
  const asReviewer = () => context({ id: reviewer.id, role: 'editor', name: 'Rita' })
  const asBot = () => context({ id: bot.id, role: 'ai', name: 'Bot' })

  it('a writer submits, a reviewer approves: the submitted version is published, by the reviewer', async () => {
    const page = await createPage(asWriter(), { title: 'Opening hours', slug: 'opening-hours' })
    const v2 = await saveDraft(asWriter(), page.id, { content: [hero('h1', 'Open daily')], baseVersionId: page.draft!.id })
    const request = await submitForReview(asWriter(), { collection: 'pages', id: page.id, note: 'Ready' })
    expect(request).toMatchObject({ status: 'pending', versionId: v2.id, title: 'Opening hours', note: 'Ready', submittedBy: { name: 'Wendy' }, changedSince: false })

    // The writer may not approve; the reviewer sees it waiting.
    await expect(approveReview(asWriter(), request.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await getReviewQueue(asReviewer())).requests.map(item => item.id)).toEqual([request.id])
    expect((await getReviewQueue(asWriter())).requests).toEqual([])
    // A plugin acting as itself has no review queue (decision 0055), whatever it may publish.
    await expect(getReviewQueue(context(pluginActor('shop')))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await countReviewQueue(asReviewer())).toEqual({ count: 1 })

    // Edited after submitting: approving still publishes the reviewed version.
    await saveDraft(asWriter(), page.id, { content: [hero('h1', 'Open daily, not on Sunday')], baseVersionId: v2.id })
    expect((await getReviewQueue(asReviewer())).requests[0]!.changedSince).toBe(true)
    const approved = await approveReview(asReviewer(), request.id, { comment: 'Nice' })
    expect(approved).toMatchObject({ status: 'approved', comment: 'Nice', reviewedBy: { name: 'Rita' } })
    expect((await getPage(asReviewer(), page.id)).publishedVersionId).toBe(v2.id)
    const actions = (await test.db.select().from(tables.auditLog)).map(entry => entry.action)
    expect(actions).toEqual(expect.arrayContaining(['reviews.submit', 'reviews.approve', 'collections.pages.publish']))
    await expect(approveReview(asReviewer(), request.id)).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('sends back with a comment, which the writer sees; resubmitting replaces a pending request', async () => {
    const page = await createPage(asWriter(), { title: 'Prices', slug: 'prices' })
    await expect(sendBackReview(asReviewer(), (await submitForReview(asWriter(), { collection: 'pages', id: page.id })).id, { comment: '' })).rejects.toMatchObject({ code: 'VALIDATION' })
    const pending = (await listReviewRequests(asWriter(), { collection: 'pages', id: page.id }))[0]!
    const sentBack = await sendBackReview(asReviewer(), pending.id, { comment: 'Add the VAT note' })
    expect(sentBack).toMatchObject({ status: 'sent-back', comment: 'Add the VAT note' })
    expect((await getPage(asWriter(), page.id)).status).toBe('draft')

    const first = await submitForReview(asWriter(), { collection: 'pages', id: page.id })
    const second = await submitForReview(asWriter(), { collection: 'pages', id: page.id, note: 'Again' })
    const history = await listReviewRequests(asWriter(), { collection: 'pages', id: page.id })
    expect(history.find(item => item.id === first.id)?.status).toBe('superseded')
    expect(history[0]).toMatchObject({ id: second.id, status: 'pending' })
    expect((await withdrawReview(asWriter(), second.id)).status).toBe('withdrawn')
  })

  it('refuses what cannot be reviewed', async () => {
    const page = await createPage(asReviewer(), { title: 'Live', slug: 'live' })
    const { publishPage } = await import('../../pages/server/pages')
    await publishPage(asReviewer(), page.id, {})
    await expect(submitForReview(asWriter(), { collection: 'pages', id: page.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(submitForReview(asBot(), { collection: 'navigation', id: '1' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('puts the AI\'s unreviewed changes in the same queue', async () => {
    const page = await createPage(asBot(), { title: 'Drafted by AI', slug: 'drafted-by-ai' })
    const queue = await getReviewQueue(asReviewer())
    expect(queue.aiChanges.map(change => change.entryId)).toEqual([page.id])
    // The writer may not publish pages: no AI changes to review.
    expect((await getReviewQueue(asWriter())).aiChanges).toEqual([])
  })
})
