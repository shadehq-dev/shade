import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import type { Actor } from '../../../../kernel/actor.ts'
import { pluginActor, systemActor } from '../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { log } from '../../../../kernel/log.ts'
import { dataTokenActions, setCustomRoles, type EntryLimit } from '../../../../kernel/permissions.ts'
import { trace } from '../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import {
  createEntry,
  deleteEntry,
  getEntry,
  listEntries,
  listEntryVersions,
  publishEntry,
  restoreEntryVersion,
  saveEntry,
  unpublishEntry
} from '../../../../features/entries/server/collections.ts'
import { getEntryGroups, setEntryGroups } from '../../../../features/entries/server/entry-groups.ts'
import { purgeEntry, restoreEntry } from '../../../../features/entries/server/trash.ts'
import { emptyTrash, listTrash } from '../../../../features/trash/server/trash.ts'
import { createTeamGroup, deleteTeamGroup } from '../../../../features/team/server/groups.ts'
import { createSchedule } from '../../../../features/publishing/server/schedules.ts'
import { approveReview, sendBackReview, submitForReview } from '../../../../features/publishing/server/reviews.ts'
import { loadEntryProbe, POSTS, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'

// Entry limits of custom roles and entry groups (decision 0006 point 17), enforced by the entry services. Integration
// tests against Postgres: skipped unless SHADE_TEST_DATABASE_URL is set (see kernel/db/testing.ts).

const posts = (...verbs: string[]) => verbs.map(verb => `collections.${POSTS}.${verb}`)

describe.skipIf(!TEST_DATABASE_URL)('entry limits and entry groups (decision 0006 point 17)', () => {
  let test: TestDatabase

  afterAll(() => {
    resetEntryProbe()
    setCustomRoles([])
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
    await test.db.insert(tables.settings).values({
      id: 1,
      values: { siteName: 'Site', siteUrl: 'https://example.org', languages: { default: 'nl', others: [] }, defaultSeo: { titleTemplate: '%s' } } as never
    })
    // The role's row, for the members' foreign key; what it allows is set in memory (`limit`).
    await test.db.insert(tables.customRoles).values({ key: 'writer', name: 'Writer' })
    limit(null)
  })
  afterEach(async () => {
    await test.drop()
  })

  /** The role `writer`: every action on the posts, with this limit on them. */
  function limit(posted: EntryLimit | null) {
    setCustomRoles([{ key: 'writer', actions: posts('read', 'create', 'update', 'delete', 'publish'), entryLimits: posted ? { [POSTS]: posted } : {} }])
  }

  const context = (actor: ServiceContext['actor']): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }
  })
  const admin = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const member = async (name: string): Promise<Actor> => {
    const [row] = await test.db.insert(tables.teamMembers).values({ email: `${name.toLowerCase()}@example.test`, name, role: 'editor', customRole: 'writer' }).returning()
    return { id: row!.id, role: 'editor', name, customRole: 'writer' }
  }
  const post = (as: ServiceContext, title: string) => createEntry(as, POSTS, { data: { title, slug: title.toLowerCase().replace(/\W+/g, '-') } })

  /** Ann and Bob in North, Cas in South; a post by each. */
  async function team() {
    const [ann, bob, cas] = [await member('Ann'), await member('Bob'), await member('Cas')]
    const north = await createTeamGroup(admin(), { name: 'North', members: [ann.id, bob.id] })
    const south = await createTeamGroup(admin(), { name: 'South', members: [cas.id] })
    const [byAnn, byBob, byCas] = [await post(context(ann), 'Ann'), await post(context(bob), 'Bob'), await post(context(cas), 'Cas')]
    return { ann, bob, cas, north, south, byAnn, byBob, byCas }
  }

  /** Whether `as` may change `entry`: saving, publishing, unpublishing, deleting, restoring from the trash. */
  async function mayChange(as: Actor, id: string): Promise<boolean> {
    const ctx = context(as)
    const before = await getEntry(admin(), POSTS, id)
    const saved = await saveEntry(ctx, POSTS, id, { data: { ...before.data, title: `${String(before.data.title)}!` }, baseVersionId: before.meta.latestVersionId }).then(() => true, refused)
    expect(await publishEntry(ctx, POSTS, id, {}).then(() => true, refused)).toBe(saved)
    expect(await unpublishEntry(ctx, POSTS, id).then(() => true, refused)).toBe(saved)
    expect(await deleteEntry(ctx, POSTS, id).then(() => true, refused)).toBe(saved)
    if (!saved) await deleteEntry(admin(), POSTS, id)
    expect(await restoreEntry(ctx, POSTS, id).then(() => true, refused)).toBe(saved)
    if (!saved) await restoreEntry(admin(), POSTS, id)
    return saved
  }
  const refused = (error: unknown) => {
    expect(error).toMatchObject({ code: 'FORBIDDEN' })
    return false
  }

  it('copies the creator\'s groups onto a new entry, for a person and their tokens, never for core, plugins or services', async () => {
    const { ann, cas, north, south, byAnn, byCas } = await team()
    await createTeamGroup(admin(), { name: 'East', members: [cas.id] })
    expect(await getEntryGroups(admin(), POSTS, byAnn.id)).toEqual([north.id])
    // The groups at the moment it was made: a group the creator joined since is not copied.
    expect(await getEntryGroups(admin(), POSTS, byCas.id)).toEqual([south.id])
    // A token acts as its owner: its entries are theirs, in their groups.
    const byToken = await post(context({ ...ann, token: { kind: 'automation' as const, actions: posts('create') } }), 'Token')
    expect(byToken.meta.createdBy).toBe(ann.id)
    expect(await getEntryGroups(admin(), POSTS, byToken.id)).toEqual([north.id])
    const byData = await post(context({ ...ann, token: { kind: 'data' as const, actions: dataTokenActions({ [POSTS]: 'write' }) } }), 'Data')
    expect(await getEntryGroups(admin(), POSTS, byData.id)).toEqual([north.id])
    // No team member behind these.
    for (const [actor, title] of [[systemActor('test'), 'System'], [{ ...pluginActor('entry-probe'), uses: posts('create') }, 'Plugin'], [{ id: SYSTEM_ACTOR_ID, role: 'admin' as const, name: 'CLI' }, 'Cli']] as const) {
      const made = await createEntry(context(actor as Actor), POSTS, { data: { title, slug: title.toLowerCase() } }).catch(() => null)
      if (made) expect(await getEntryGroups(admin(), POSTS, made.id)).toEqual([])
    }
  })

  it('changes nothing until a limit is set: every entry is the member\'s to change', async () => {
    const { ann, byCas } = await team()
    expect(await mayChange(ann, byCas.id)).toBe(true)
  })

  it('limited to their own entries, lets a member change those, and view but not change the others', async () => {
    const { ann, byAnn, byBob } = await team()
    limit('own')
    expect(await mayChange(ann, byAnn.id)).toBe(true)
    expect(await mayChange(ann, byBob.id)).toBe(false)
    const error = await saveEntry(context(ann), POSTS, byBob.id, { data: byBob.data, baseVersionId: byBob.meta.latestVersionId }).catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'FORBIDDEN', key: 'entries.errors.onlyOwn', message: 'Your role may change only the posts you created' })
    // Viewing stays as the collection allows, with the entries the member can't change marked.
    expect((await getEntry(context(ann), POSTS, byBob.id)).meta.limited).toBe(true)
    expect((await getEntry(context(ann), POSTS, byAnn.id)).meta.limited).toBeUndefined()
    const listed = await listEntries(context(ann), POSTS, {})
    expect(listed.total).toBe(3)
    expect(listed.items.filter(item => item.meta.limited).map(item => item.data.title)).toEqual(expect.arrayContaining(['Bob', 'Cas']))
    expect(listed.items.find(item => item.id === byAnn.id)?.meta.limited).toBeUndefined()
    expect((await listEntryVersions(context(ann), POSTS, byBob.id, {})).total).toBeGreaterThan(0)
    // Creating stays allowed.
    await post(context(ann), 'Ann two')
  })

  it('limited to their group\'s entries, lets a member change those and their own, never another group\'s', async () => {
    const { ann, byBob, byCas, byAnn } = await team()
    limit('group')
    expect(await mayChange(ann, byBob.id)).toBe(true)
    expect(await mayChange(ann, byAnn.id)).toBe(true)
    expect(await mayChange(ann, byCas.id)).toBe(false)
    expect(await saveEntry(context(ann), POSTS, byCas.id, { data: byCas.data, baseVersionId: byCas.meta.latestVersionId }).catch((e: unknown) => e))
      .toMatchObject({ code: 'FORBIDDEN', key: 'entries.errors.onlyGroup' })
    const listed = await listEntries(context(ann), POSTS, {})
    expect(listed.items.filter(item => item.meta.limited).map(item => item.id)).toEqual([byCas.id])
  })

  it('holds for restoring a version and deleting forever', async () => {
    const { ann, byBob } = await team()
    const saved = await saveEntry(admin(), POSTS, byBob.id, { data: { ...byBob.data, title: 'Bob 2' }, baseVersionId: byBob.meta.latestVersionId })
    limit('own')
    await expect(restoreEntryVersion(context(ann), POSTS, byBob.id, byBob.meta.latestVersionId!, { baseVersionId: saved.meta.latestVersionId })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await deleteEntry(admin(), POSTS, byBob.id)
    await expect(purgeEntry(context(ann), POSTS, byBob.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // The trash shows it, marked; emptying it keeps what the member may not delete.
    const trash = await listTrash(context(ann), {})
    expect(trash.items.find(item => item.id === byBob.id)).toMatchObject({ limited: true })
    expect(await emptyTrash(context(ann))).toEqual({ deleted: 0, kept: 1 })
    await purgeEntry(admin(), POSTS, byBob.id)
  })

  it('checks each item of a bulk action, so a mix of entries is partly done and the refused ones are reported', async () => {
    const { ann, byAnn, byBob, byCas } = await team()
    limit('own')
    const results = await Promise.all([byAnn, byBob, byCas].map(entry => publishEntry(context(ann), POSTS, entry.id, {}).then(() => 'published', (error: { code: string }) => error.code)))
    expect(results).toEqual(['published', 'FORBIDDEN', 'FORBIDDEN'])
    expect((await getEntry(admin(), POSTS, byAnn.id)).meta.status).toBe('published')
    expect((await getEntry(admin(), POSTS, byBob.id)).meta.status).toBe('draft')
  })

  it('holds for a member\'s tokens: automation and data tokens follow their limits', async () => {
    const { ann, byAnn, byBob } = await team()
    limit('own')
    for (const token of [{ ...ann, token: { kind: 'automation' as const, actions: posts('update', 'publish') } }, { ...ann, token: { kind: 'data' as const, actions: dataTokenActions({ [POSTS]: 'write' as const }) } }]) {
      await expect(publishEntry(context(token), POSTS, byBob.id, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await publishEntry(context(token), POSTS, byAnn.id, {})
    }
  })

  it('never applies to admins, editors with the defaults, or the AI', async () => {
    const { byBob } = await team()
    limit('own')
    await publishEntry(admin(), POSTS, byBob.id, {})
    await unpublishEntry(context({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Ed' }), POSTS, byBob.id)
    const ai = context({ id: SYSTEM_ACTOR_ID, role: 'ai', name: 'AI', customRole: 'writer' })
    const current = await getEntry(admin(), POSTS, byBob.id)
    await saveEntry(ai, POSTS, byBob.id, { data: { ...current.data, title: 'By AI' }, baseVersionId: current.meta.latestVersionId })
  })

  it('holds for schedules and reviews: scheduling, approving and sending back count as publishing', async () => {
    const { ann, bob, byAnn, byBob } = await team()
    limit('own')
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)
    await expect(createSchedule(context(ann), { target: { type: 'entry', collection: POSTS, id: byBob.id }, action: 'publish', date: tomorrow, time: '10:00' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await createSchedule(context(ann), { target: { type: 'entry', collection: POSTS, id: byAnn.id }, action: 'publish', date: tomorrow, time: '10:00' })
    // Submitting someone else's entry is a change of theirs too.
    await expect(submitForReview(context(ann), { collection: POSTS, id: byBob.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const request = await submitForReview(context(bob), { collection: POSTS, id: byBob.id })
    await expect(approveReview(context(ann), request.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(sendBackReview(context(ann), request.id, { comment: 'No' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await getEntry(admin(), POSTS, byBob.id)).meta.status).toBe('draft')
    await approveReview(context(bob), request.id)
  })

  it('lets admins change an entry\'s groups, audited, which moves it in or out of a member\'s reach', async () => {
    const { ann, byCas, north, south } = await team()
    limit('group')
    expect(await mayChange(ann, byCas.id)).toBe(false)
    expect(await setEntryGroups(admin(), POSTS, byCas.id, { groups: [south.id, north.id] })).toEqual([north.id, south.id].sort())
    expect(await mayChange(ann, byCas.id)).toBe(true)
    const audit = (await test.db.select().from(tables.auditLog)).find(entry => entry.action === `collections.${POSTS}.groups`)
    expect(audit).toMatchObject({ targetId: byCas.id, meta: { added: [north.id], removed: [] } })
    await expect(setEntryGroups(admin(), POSTS, byCas.id, { groups: ['00000000-0000-4000-8000-00000000000a'] })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'groups' }] })
    // Admins only: not the member, not an editor with the defaults.
    await expect(setEntryGroups(context(ann), POSTS, byCas.id, { groups: [] })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getEntryGroups(context({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Ed' }), POSTS, byCas.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('takes a deleted group off every entry, and a member then reaches only their own', async () => {
    const { ann, byBob, north } = await team()
    limit('group')
    expect(await mayChange(ann, byBob.id)).toBe(true)
    await deleteTeamGroup(admin(), north.id)
    expect(await getEntryGroups(admin(), POSTS, byBob.id)).toEqual([])
    expect(await mayChange(ann, byBob.id)).toBe(false)
  })

  it('forgets an entry\'s groups when it is deleted forever', async () => {
    const { byBob } = await team()
    await deleteEntry(admin(), POSTS, byBob.id)
    await purgeEntry(admin(), POSTS, byBob.id)
    expect((await test.db.select().from(tables.entryGroups)).filter(row => row.entryId === byBob.id)).toEqual([])
  })
})
