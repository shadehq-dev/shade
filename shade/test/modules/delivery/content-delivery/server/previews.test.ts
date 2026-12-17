import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { forModule, moduleOfContext, type ServiceContext } from '../../../../../kernel/context.ts'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import { setCustomRoles } from '../../../../../modules/team/team/shared/roles.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { POSTS, loadEntryProbe, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { createEntry, publishEntry, saveEntry } from '../../../../../modules/content/entries/server/collections.ts'
import { createTeamMember } from '../../../../../modules/team/team/server/team.ts'
import { createFrontend } from '../../../../../modules/delivery/content-delivery/server/frontends.ts'
import { createEntryPreview, createSetPreview, listPreviewShares, listSetPreviewShares, previewFrontends, previewLinkFor, readContentPreview, revokePreviewShare } from '../../../../../modules/delivery/content-delivery/server/previews.ts'
import { createPreviewTokens, readPreviewToken } from '../../../../../modules/content/preview/server/preview.ts'
import { testContext } from '../../../../testing/context.ts'

/* Core previews of entries and version sets (C14; sets E4 point 4): links, share links, and the content API's read of them. */

const SECRET = 'a-preview-secret-of-at-least-32-characters'

describe('core previews (C14)', () => {
  let test: TestDatabase

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test)
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: ServiceContext['actor']): ServiceContext => testContext(test.db, {
    actor,
    previews: createPreviewTokens(SECRET)
  })
  const system = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  /** A site's read token, as the content API's caller. */
  const reader = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Site', token: { kind: 'read', actions: [] } })
  let eva: ServiceContext
  let evaId: string
  let site: string
  beforeEach(async () => {
    const user = await createTeamMember(system(), { email: 'eva@example.test', name: 'Eva', role: 'editor', password: 'a-long-enough-password' })
    evaId = user.id
    eva = context({ id: user.id, role: 'editor', name: 'Eva' })
    site = (await createFrontend(system(), { name: 'Blog', address: 'https://blog.example.org', previewPath: '/preview' })).id
  })
  const tokenOf = (url: string) => new URL(url).searchParams.get('token')!

  it('shows a draft in the published shape, through a link to the frontend\'s preview route that lives 10 minutes', async () => {
    const post = await createEntry(eva, POSTS, { data: { title: 'Spring is here', slug: 'spring', date: '2026-12-01', excerpt: 'Draft text' } })
    const now = new Date()
    const link = await createEntryPreview(eva, POSTS, post.id, {}, now)
    expect(link.url).toMatch(/^https:\/\/blog\.example\.org\/preview\?token=/)
    expect(link.share).toBeNull()
    // In whole seconds, as the token keeps it.
    expect(now.getTime() + 10 * 60_000 - new Date(link.expiresAt).getTime()).toBeLessThan(1000)
    expect(await previewFrontends(eva)).toEqual([{ id: site, name: 'Blog' }])

    const shown = await readContentPreview(reader(), { token: tokenOf(link.url) })
    expect(shown).toMatchObject({ kind: 'entry', locale: null, entry: { id: post.id, collection: POSTS, data: { title: 'Spring is here', excerpt: 'Draft text' } } })
    // A version made later is not what the link shows: it is pinned to the latest when made.
    await saveEntry(eva, POSTS, post.id, { data: { title: 'Spring is really here', slug: 'spring', date: '2026-12-01' }, baseVersionId: post.meta.latestVersionId })
    expect(await readContentPreview(reader(), { token: tokenOf(link.url) })).toMatchObject({ entry: { data: { title: 'Spring is here' } } })
    // After 10 minutes it shows nothing.
    await expect(readContentPreview(reader(), { token: tokenOf(link.url) }, new Date(now.getTime() + 10 * 60_000 + 1000))).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    // Audited, without the token.
    const [entry] = (await listAudit(system(), { action: 'content.preview' })).items
    expect(entry).toMatchObject({ targetType: POSTS, targetId: post.id })
    expect(JSON.stringify(entry)).not.toContain(tokenOf(link.url))
  })

  it('refuses forged and plugin tokens, and shows nothing once its maker may no longer read it', async () => {
    const post = await createEntry(eva, POSTS, { data: { title: 'Secret plans', slug: 'secret', date: '2026-12-01' } })
    const token = tokenOf((await createEntryPreview(eva, POSTS, post.id, {})).url)
    await expect(readContentPreview(reader(), { token: `${token}x` })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    const moduleToken = createPreviewTokens(SECRET).sign({ plugin: 'website', subject: post.id, versionId: post.meta.latestVersionId! }).token
    await expect(readContentPreview(reader(), { token: moduleToken })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    // Eva switched off: her links open nothing.
    await test.owner.update(tables.teamMembers).set({ active: false }).where(eq(tables.teamMembers.id, evaId))
    await expect(readContentPreview(reader(), { token })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('makes share links of up to 7 days that are listed and can be revoked', async () => {
    const post = await createEntry(eva, POSTS, { data: { title: 'For the client', slug: 'client', date: '2026-12-01' } })
    const now = new Date()
    const shared = await createEntryPreview(eva, POSTS, post.id, { shareHours: 72 }, now)
    expect(shared.share).toBeTruthy()
    expect(now.getTime() + 72 * 3_600_000 - new Date(shared.expiresAt).getTime()).toBeLessThan(1000)
    await expect(createEntryPreview(eva, POSTS, post.id, { shareHours: 169 })).rejects.toMatchObject({ code: 'VALIDATION' })
    const later = new Date(now.getTime() + 2 * 24 * 3_600_000)
    expect(await readContentPreview(reader(), { token: tokenOf(shared.url) }, later)).toMatchObject({ kind: 'entry' })

    const listed = await listPreviewShares(eva, { collection: POSTS, entryId: post.id })
    expect(listed).toEqual([expect.objectContaining({ id: shared.share, frontend: 'Blog', createdBy: 'Eva', revokedAt: null })])
    expect(JSON.stringify(listed)).not.toContain(tokenOf(shared.url))
    await revokePreviewShare(eva, shared.share!)
    await expect(readContentPreview(reader(), { token: tokenOf(shared.url) }, later)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    expect((await listPreviewShares(eva, { collection: POSTS, entryId: post.id }))[0]!.revokedAt).not.toBeNull()
    // Bounded (mess review 4e): the newest only.
    const newer = await createEntryPreview(eva, POSTS, post.id, { shareHours: 24 }, new Date(now.getTime() + 1000))
    expect((await listPreviewShares(eva, { collection: POSTS, entryId: post.id }, new Date(), 1)).map(share => share.id)).toEqual([newer.share])
    expect((await listAudit(system(), { action: 'content.preview.revoke' })).total).toBe(1)
  })

  it('previews a module\'s version set, read from the module as the link\'s maker at every read (E4 point 4)', async () => {
    const live = await createEntry(eva, POSTS, { data: { title: 'Old news', slug: 'old', date: '2026-11-01' } })
    await publishEntry(eva, POSTS, live.id, {})
    const coming = await createEntry(eva, POSTS, { data: { title: 'Coming soon', slug: 'coming', date: '2026-12-01' } })
    const draft = coming.meta.latestVersionId!
    await saveEntry(eva, POSTS, coming.id, { data: { title: 'Coming later', slug: 'coming', date: '2026-12-01' }, baseVersionId: draft })
    const asked: { subject: string, actor: string | undefined, plugin: string | null }[] = []
    let gone = false
    await loadEntryProbe(test, {
      extend: {
        previewSets: async (ctx, subject) => {
          asked.push({ subject, actor: ctx.actor?.id, plugin: moduleOfContext(ctx) })
          return gone ? null : { name: 'Winter', items: [{ collection: POSTS, id: coming.id, action: 'publish', versionId: draft }, { collection: POSTS, id: live.id, action: 'unpublish', versionId: null }] }
        }
      }
    })
    const probe = forModule(eva, 'entry-probe')
    const link = await createSetPreview(probe, { subject: 'winter', shareHours: 1 })
    const shown = await readContentPreview(reader(), { token: tokenOf(link.url) })
    // The version the set keeps, not the latest; and what it takes off.
    expect(shown).toMatchObject({ kind: 'set', name: 'Winter', removed: [{ collection: POSTS, id: live.id }] })
    expect(shown.kind === 'set' && shown.entries.map(entry => entry.data.title)).toEqual(['Coming soon'])
    // Asked as the maker, in the module's context, each time.
    expect(asked.at(-1)).toEqual({ subject: 'winter', actor: evaId, plugin: 'entry-probe' })
    expect((await listSetPreviewShares(probe, 'winter')).map(share => share.id)).toEqual([link.share])
    expect(await listSetPreviewShares(probe, 'summer')).toEqual([])
    const [audit] = (await listAudit(system(), { action: 'content.preview' })).items
    expect(audit).toMatchObject({ targetType: 'entry-probe', targetId: 'winter' })

    // Gone (the module answers null), or the module switched off: the link shows nothing.
    gone = true
    await expect(readContentPreview(reader(), { token: tokenOf(link.url) })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(createSetPreview(probe, { subject: 'winter' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    gone = false
    setInstalledModuleSwitch(['entry-probe'], [])
    await expect(readContentPreview(reader(), { token: tokenOf(link.url) })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    setInstalledModuleSwitch(['entry-probe'], ['entry-probe'])
    expect(await readContentPreview(reader(), { token: tokenOf(link.url) })).toMatchObject({ kind: 'set' })

    // Only from a module's context, and a module with preview sets; never a read token.
    await expect(createSetPreview(eva, { subject: 'winter' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listSetPreviewShares(eva, 'winter')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(createSetPreview(forModule(eva, 'other-probe'), { subject: 'winter' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createSetPreview(forModule(reader(), 'entry-probe'), { subject: 'winter' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('lets a set\'s share be revoked by its maker, or through its module\'s context, never by another plugin or member (E4 point 4)', async () => {
    const post = await createEntry(eva, POSTS, { data: { title: 'In a set', slug: 'in-set', date: '2026-12-01' } })
    await loadEntryProbe(test, { extend: { previewSets: async () => ({ name: 'Set', items: [{ collection: POSTS, id: post.id, action: 'publish', versionId: null }] }) } })
    const share = async () => (await createSetPreview(forModule(eva, 'entry-probe'), { subject: 'set', shareHours: 1 })).share!
    const ben = await createTeamMember(system(), { email: 'ben@example.test', name: 'Ben', role: 'editor', password: 'a-long-enough-password' })
    const asBen = context({ id: ben.id, role: 'editor', name: 'Ben' })

    const first = await share()
    await expect(revokePreviewShare(asBen, first)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(revokePreviewShare(forModule(asBen, 'other-probe'), first)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Through the module's context (it checked its own manage action first).
    await revokePreviewShare(forModule(asBen, 'entry-probe'), first)
    // By its maker, anywhere.
    const second = await share()
    await revokePreviewShare(eva, second)
    expect((await listSetPreviewShares(forModule(eva, 'entry-probe'), 'set')).every(listed => listed.revokedAt)).toBe(true)
    const revokes = (await listAudit(system(), { action: 'content.preview.revoke' })).items
    expect(revokes.map(entry => [entry.targetType, entry.targetId])).toEqual([['entry-probe', 'set'], ['entry-probe', 'set']])
  })

  it('makes links for a person signed in: an admin, an editor, a custom role; never the AI, a token, a module or core\'s own work', async () => {
    const post = await createEntry(eva, POSTS, { data: { title: 'Who may show it', slug: 'who', date: '2026-12-01' } })
    const make = (actor: ServiceContext['actor']) => createEntryPreview(context(actor), POSTS, post.id, {}).then(() => 'made', (error: { code?: string }) => error.code)
    setCustomRoles([{ key: 'previewer', actions: ['content.read', `collections.${POSTS}.read`] }])
    try {
      expect(await make({ id: evaId, role: 'admin', name: 'Eva' })).toBe('made')
      expect(await make({ id: evaId, role: 'editor', name: 'Eva' })).toBe('made')
      expect(await make({ id: evaId, role: 'editor', name: 'Eva', customRole: 'previewer' })).toBe('made')
      expect(await make({ id: evaId, role: 'ai', name: 'Assistant' })).toBe('FORBIDDEN')
      for (const kind of ['read', 'automation', 'data'] as const) {
        expect(await make({ id: evaId, role: 'admin', name: 'Eva', token: { kind, actions: ['content.read', `collections.${POSTS}.read`] } }), kind).toBe('FORBIDDEN')
      }
      expect(await make({ id: evaId, role: 'ai', name: 'Assistant', token: { kind: 'mcp', actions: [] } })).toBe('FORBIDDEN')
      expect(await make({ id: 'entry-probe', role: 'package', name: 'entry-probe', plugin: 'entry-probe' })).toBe('FORBIDDEN')
      expect(await make({ id: SYSTEM_ACTOR_ID, role: 'system', name: 'retention' })).toBe('FORBIDDEN')
    } finally {
      setCustomRoles([])
    }
  })

  it('needs a frontend with a preview route, a collection with a public API and a saved version', async () => {
    await test.owner.update(tables.frontends).set({ previewPath: null })
    const post = await createEntry(eva, POSTS, { data: { title: 'Nowhere to show', slug: 'nowhere', date: '2026-12-01' } })
    await expect(createEntryPreview(eva, POSTS, post.id, {})).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(createFrontend(system(), { name: 'Bad', address: 'https://bad.example.org', previewPath: 'preview?x=1' })).rejects.toMatchObject({ code: 'VALIDATION' })
    // A read token never makes links.
    await expect(createEntryPreview(reader(), POSTS, post.id, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('gives a module a link of its own record at the preview route of a frontend, its own token read back by it only', async () => {
    const pages = forModule(eva, 'pages-probe')
    const link = await previewLinkFor(pages, { subject: 'page-1', versionId: '1c6f7f6e-4d2b-4d8b-8b2f-3e5c9f2d1b22' })
    expect(link.url.startsWith('https://blog.example.org/preview?token=')).toBe(true)
    expect(readPreviewToken(pages, tokenOf(link.url))).toMatchObject({ plugin: 'pages-probe', subject: 'page-1' })
    expect(readPreviewToken(forModule(eva, 'other-probe'), tokenOf(link.url))).toBeNull()
    // Core never reads it as one of its own.
    await expect(readContentPreview(reader(), { token: tokenOf(link.url) })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })
})
