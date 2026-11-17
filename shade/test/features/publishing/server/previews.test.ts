import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { forPlugin, type ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { POSTS, loadEntryProbe, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createEntry, publishEntry, saveEntry } from '../../../../features/entries/server/collections.ts'
import { createTeamMember } from '../../../../features/team/server/team.ts'
import { createFrontend } from '../../../../features/publishing/server/frontends.ts'
import { createEntryPreview, createReleasePreview, listPreviewShares, previewFrontends, previewLinkFor, readContentPreview, revokePreviewShare } from '../../../../features/publishing/server/previews.ts'
import { addToRelease, createRelease } from '../../../../features/publishing/server/releases.ts'
import { createPreviewTokens, readPreviewToken } from '../../../../features/preview/server/preview.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/* Core previews of entries and releases (C14): links, share links, and the content API's read of them. */

const SECRET = 'a-preview-secret-of-at-least-32-characters'

describe('core previews (C14)', () => {
  let test: TestDatabase

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: ServiceContext['actor']): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    previews: createPreviewTokens(SECRET),
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }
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
    const pluginToken = createPreviewTokens(SECRET).sign({ plugin: 'website', subject: post.id, versionId: post.meta.latestVersionId! }).token
    await expect(readContentPreview(reader(), { token: pluginToken })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    // Eva switched off: her links open nothing.
    await test.db.update(tables.teamMembers).set({ active: false }).where(eq(tables.teamMembers.id, evaId))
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

  it('previews an open release: its drafts as it would publish them, and what it unpublishes', async () => {
    const live = await createEntry(eva, POSTS, { data: { title: 'Old news', slug: 'old', date: '2026-11-01' } })
    await publishEntry(eva, POSTS, live.id, {})
    const coming = await createEntry(eva, POSTS, { data: { title: 'New news', slug: 'new', date: '2026-12-01' } })
    const release = await createRelease(eva, { name: 'December', description: '' })
    await addToRelease(eva, release.id, { collection: POSTS, id: coming.id })
    await addToRelease(eva, release.id, { collection: POSTS, id: live.id, action: 'unpublish' })
    const link = await createReleasePreview(eva, release.id, { locale: 'nl' })
    const shown = await readContentPreview(reader(), { token: tokenOf(link.url) })
    expect(shown).toMatchObject({ kind: 'release', name: 'December', removed: [{ collection: POSTS, id: live.id }] })
    expect(shown.kind === 'release' && shown.entries.map(entry => entry.data.title)).toEqual(['New news'])
  })

  it('needs a frontend with a preview route, a collection with a public API and a saved version', async () => {
    await test.db.update(tables.frontends).set({ previewPath: null })
    const post = await createEntry(eva, POSTS, { data: { title: 'Nowhere to show', slug: 'nowhere', date: '2026-12-01' } })
    await expect(createEntryPreview(eva, POSTS, post.id, {})).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(createFrontend(system(), { name: 'Bad', address: 'https://bad.example.org', previewPath: 'preview?x=1' })).rejects.toMatchObject({ code: 'VALIDATION' })
    // A read token never makes links.
    await expect(createEntryPreview(reader(), POSTS, post.id, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('gives a plugin a link of its own record at the preview route of a frontend, its own token read back by it only', async () => {
    const pages = forPlugin(eva, 'pages-probe')
    const link = await previewLinkFor(pages, { subject: 'page-1', versionId: '1c6f7f6e-4d2b-4d8b-8b2f-3e5c9f2d1b22' })
    expect(link.url.startsWith('https://blog.example.org/preview?token=')).toBe(true)
    expect(readPreviewToken(pages, tokenOf(link.url))).toMatchObject({ plugin: 'pages-probe', subject: 'page-1' })
    expect(readPreviewToken(forPlugin(eva, 'other-probe'), tokenOf(link.url))).toBeNull()
    // Core never reads it as one of its own.
    await expect(readContentPreview(reader(), { token: tokenOf(link.url) })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })
})
