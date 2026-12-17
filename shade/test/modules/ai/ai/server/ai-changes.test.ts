import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { MENU, PAGES, POSTS, createPage, getPage, loadEntryProbe, publishPage, resetEntryProbe, saveDraft } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { createEntry, deleteEntry, getEntry, saveEntry } from '../../../../../modules/content/entries/server/collections.ts'
import { restoreEntry } from '../../../../../modules/content/entries/server/trash.ts'
import { createTeamMember, updateTeamMember } from '../../../../../modules/team/team/server/team.ts'
import type { TeamMember } from '../../../../../modules/team/team/shared/auth.ts'
import { aiChangesInbox, countAiChangesAwaiting, listAiChanges, revertAiChange } from '../../../../../modules/ai/ai/server/ai-changes.ts'
import { testContext } from '../../../../testing/context.ts'

/** A page's tree of one rule (`<hr>`), its id given; `size` names its class, so two sizes are two versions. */
const spacer = (id: string, size = 'md') => ({ version: 2, nodes: [{ id, type: 'element', tag: 'hr', attributes: { title: { kind: 'literal', value: { nl: size } } } }] })

describe('AI changes', () => {
  let test: TestDatabase
  let ai: TeamMember

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test)
    ai = await createTeamMember(admin(), { email: 'bot@example.com', name: 'Bot', role: 'ai' })
  })
  afterEach(async () => {
    await test.drop()
  })

  function context(actor: ServiceContext['actor']): ServiceContext {
    return testContext(test.db, { actor })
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

  it('leaves undoing an AI change to a person: never the AI or its MCP token, but an editor and their automation token', async () => {
    const post = await createEntry(admin(), POSTS, { data: { title: 'Door een mens', slug: 'door-een-mens' } })
    const aiEdit = await saveEntry(asAi(), POSTS, post.id, { data: { ...post.data, title: 'Door de AI' }, baseVersionId: post.meta.latestVersionId })
    const refusal = { code: 'FORBIDDEN', key: 'ai.errors.aiCannotRevert' }
    await expect(revertAiChange(asAi(), aiEdit.meta.latestVersionId!, { collection: POSTS })).rejects.toMatchObject(refusal)
    await expect(revertAiChange(context({ id: ai.id, role: 'ai', name: ai.name, token: { kind: 'mcp', actions: [] } }), aiEdit.meta.latestVersionId!, { collection: POSTS })).rejects.toMatchObject(refusal)
    const editor = await createTeamMember(admin(), { email: 'eva@example.com', name: 'Eva', role: 'editor', password: 'a-long-enough-password' })
    const token = context({ id: editor.id, role: 'editor', name: editor.name, token: { kind: 'automation', actions: [`collections.${POSTS}.read`, `collections.${POSTS}.update`] } })
    await revertAiChange(token, aiEdit.meta.latestVersionId!, { collection: POSTS })
    expect((await getEntry(admin(), POSTS, post.id)).data.title).toBe('Door een mens')
  })

  it('cannot revert a page the AI created', async () => {
    const page = await createPage(asAi(), { title: 'Van de AI', slug: 'van-de-ai' })
    const [change] = (await listAiChanges(admin(), {})).items
    expect(change).toMatchObject({ entryId: page.id, previousVersionId: null })
    await expect(revertAiChange(admin(), change!.versionId, { collection: PAGES })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(revertAiChange(admin(), '00000000-0000-4000-8000-000000000000', { collection: PAGES })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('lists AI changes to entries of other collections too, and reverts them (decision editorial:0001 point 10)', async () => {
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

  it('counts a version as an AI change by who wrote it then, not by the author role today', async () => {
    const page = await createPage(admin(), { title: 'Over ons', slug: 'over-ons', content: spacer('a') })
    const aiVersion = await saveDraft(asAi(), page.id, { content: spacer('a', 'xl'), baseVersionId: page.draft!.id })
    const editor = await createTeamMember(admin(), { email: 'editor@example.com', name: 'Eva', role: 'editor' })
    const post = await createEntry(context({ id: editor.id, role: 'editor', name: editor.name }), POSTS, { data: { title: 'Door Eva', slug: 'door-eva' } })

    // The AI account leaves the ai role, and the editor becomes one: the AI's draft still waits, Eva's post never does.
    await updateTeamMember(admin(), ai.id, { role: 'editor' })
    await updateTeamMember(admin(), editor.id, { role: 'ai' })
    expect((await listAiChanges(admin(), { pendingOnly: true })).items).toMatchObject([{ versionId: aiVersion.id }])
    expect((await listAiChanges(admin(), { collection: POSTS })).items).toEqual([])
    await expect(revertAiChange(admin(), post.meta.latestVersionId!, { collection: POSTS })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('reverts only a change that is still the latest version, so later edits by people are never undone', async () => {
    const page = await createPage(admin(), { title: 'Over ons', slug: 'over-ons', content: spacer('a') })
    const aiVersion = await saveDraft(asAi(), page.id, { content: spacer('a', 'xl'), baseVersionId: page.draft!.id })
    const edited = await saveDraft(admin(), page.id, { content: spacer('b'), baseVersionId: aiVersion.id })

    await expect(revertAiChange(admin(), aiVersion.id, { collection: PAGES })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await getPage(admin(), page.id)).data.content).toEqual(spacer('b'))
    expect((await getPage(admin(), page.id)).draft!.id).toBe(edited.id)
    // A person's own version is no AI change to revert.
    await expect(revertAiChange(admin(), edited.id, { collection: PAGES })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('refuses a revert to someone who may not update the collection', async () => {
    const page = await createPage(admin(), { title: 'Over ons', slug: 'over-ons', content: spacer('a') })
    const aiVersion = await saveDraft(asAi(), page.id, { content: spacer('a', 'xl'), baseVersionId: page.draft!.id })
    const reader = context({ id: '00000000-0000-4000-8000-0000000000aa', role: 'viewer' as never, name: 'Lezer' })
    await expect(revertAiChange(reader, aiVersion.id, { collection: PAGES })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('pages AI changes across collections newest first, with the total of all of them', async () => {
    const page = await createPage(asAi(), { title: 'Eerste', slug: 'eerste' })
    const post = await createEntry(asAi(), POSTS, { data: { title: 'Tweede', slug: 'tweede' } })
    const second = await createPage(asAi(), { title: 'Derde', slug: 'derde' })
    const first = await listAiChanges(admin(), { perPage: 2 })
    const next = await listAiChanges(admin(), { perPage: 2, page: 2 })
    expect(first.total).toBe(3)
    expect(next.total).toBe(3)
    expect([...first.items, ...next.items].map(change => change.entryId)).toEqual([second.id, post.id, page.id])
  })

  it('leaves out the changes to an entry in the trash, until it is restored (decision 0008 point 14)', async () => {
    const post = await createEntry(asAi(), POSTS, { data: { title: 'Weg', slug: 'weg' } })
    await deleteEntry(admin(), POSTS, post.id)
    expect((await listAiChanges(admin(), { pendingOnly: true })).items).toEqual([])
    await restoreEntry(admin(), POSTS, post.id)
    expect((await listAiChanges(admin(), { pendingOnly: true })).items.map(change => change.entryId)).toEqual([post.id])
  })

  it('titles a singleton change, which has no title of its own, with the collection\'s label', async () => {
    const saved = await saveEntry(asAi(), MENU, '1', { data: { items: [], note: null }, baseVersionId: null })
    expect((await listAiChanges(admin(), { collection: MENU })).items).toMatchObject([{ versionId: saved.meta.latestVersionId, collection: MENU, title: 'Menu', titleFromLabel: true }])
    // A title the entry does have still wins, and is not marked as a label for the admin to translate.
    await saveEntry(asAi(), MENU, '1', { data: { items: [], note: 'Contact' }, baseVersionId: saved.meta.latestVersionId })
    expect((await listAiChanges(admin(), { collection: MENU })).items[0]).toMatchObject({ title: 'Contact', titleFromLabel: false })
  })

  it('treats a published AI change as reviewed', async () => {
    const page = await createPage(admin(), { title: 'Over ons', slug: 'over-ons', content: spacer('a') })
    const aiVersion = await saveDraft(asAi(), page.id, { content: spacer('a', 'xl'), baseVersionId: page.draft!.id })
    await publishPage(admin(), page.id, { versionId: aiVersion.id })
    expect((await listAiChanges(admin(), { pendingOnly: true })).items).toEqual([])
    expect((await listAiChanges(admin(), {})).items).toMatchObject([{ versionId: aiVersion.id, isLatest: true, isPublished: true }])
  })

  it('counts and lists the changes awaiting review for the Inbox, each opening the review screen', async () => {
    const page = await createPage(admin(), { title: 'Over ons', slug: 'over-ons', content: spacer('a') })
    expect(await countAiChangesAwaiting(admin())).toEqual({ count: 0 })
    const aiVersion = await saveDraft(asAi(), page.id, { content: spacer('a', 'xl'), baseVersionId: page.draft!.id, note: 'Bigger space' })
    expect(await countAiChangesAwaiting(admin())).toEqual({ count: 1 })
    const { items } = await aiChangesInbox(admin())
    expect(items).toEqual([{ id: aiVersion.id, title: 'Over ons', detail: 'Bot: Bigger space', at: expect.any(String), to: '/ai-changes' }])
    await publishPage(admin(), page.id, { versionId: aiVersion.id })
    expect(await countAiChangesAwaiting(admin())).toEqual({ count: 0 })
    expect((await aiChangesInbox(admin())).items).toEqual([])
  })
})
