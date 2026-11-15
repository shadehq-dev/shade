import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { memoryCoordination, type MemoryCoordination } from '../../../../kernel/coordination/memory.ts'
import type { ShadeMessage } from '../../../../kernel/ports.ts'
import { setFeatureSwitch } from '../../../../kernel/features.ts'
import { setCustomRoles } from '../../../../kernel/permissions.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { createEntry, deleteEntry, getEntry, saveEntry } from '../../../../features/entries/server/collections.ts'
import { entryPresence, entrySavedBy, heartbeatEntry, leaveEntry, presenceChannel, PRESENCE_TTL_MS } from '../../../../features/presence/server/presence.ts'
import { createTeamMember } from '../../../../features/team/server/team.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { loadEntryProbe, MENU, PAGES, POSTS, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'

// Who else has an entry open (decision 0010 point 24, KA2), on Postgres with the ports in memory.

describe.skipIf(!TEST_DATABASE_URL)('who else has an entry open', () => {
  let test: TestDatabase
  let ports: MemoryCoordination
  let anna: { id: string }
  let bram: { id: string }
  let postId: string

  afterAll(() => {
    resetEntryProbe()
    setFeatureSwitch([])
    setCustomRoles([])
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
    setFeatureSwitch([])
    // A role that may read the posts only, not the pages.
    setCustomRoles([{ key: 'posts-reader', actions: [`collections.${POSTS}.read`] }])
    ports = memoryCoordination()
    anna = await createTeamMember(admin(), { email: 'anna@example.com', name: 'Anna', role: 'editor' })
    bram = await createTeamMember(admin(), { email: 'bram@example.com', name: 'Bram', role: 'editor' })
    postId = (await createEntry(admin(), POSTS, { data: { title: 'Nieuws' } })).id
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: ServiceContext['actor'], via: ServiceContext['via'] = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via,
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: { run: async () => {} },
    messages: ports.messages,
    cache: ports.cache
  })
  const admin = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const asAnna = (customRole?: string) => context({ id: anna.id, role: 'editor', name: 'Anna', ...(customRole ? { customRole } : {}) })
  const asBram = () => context({ id: bram.id, role: 'editor', name: 'Bram' })

  /** The messages of an entry's topic, as they come. */
  async function heard(slug: string, id: string): Promise<string[]> {
    const kinds: string[] = []
    await ports.messages.subscribe(presenceChannel(slug, id), (message: ShadeMessage) => void kinds.push(message.kind))
    return kinds
  }
  const settle = () => new Promise<void>(resolve => setImmediate(resolve))

  it('shows each member the others who have the entry open, by name, and not themselves', async () => {
    const now = Date.now()
    await heartbeatEntry(asAnna(), POSTS, postId, now)
    expect(await entryPresence(asAnna(), POSTS, postId, now)).toEqual([])
    await heartbeatEntry(asBram(), POSTS, postId, now)
    expect(await entryPresence(asAnna(), POSTS, postId, now)).toEqual([{ id: bram.id, name: 'Bram' }])
    expect(await entryPresence(asBram(), POSTS, postId, now)).toEqual([{ id: anna.id, name: 'Anna' }])
    // A singleton not saved yet has editors too.
    await heartbeatEntry(asAnna(), MENU, '1', now)
    expect(await entryPresence(asBram(), MENU, '1', now)).toEqual([{ id: anna.id, name: 'Anna' }])
  })

  it('forgets a member without a heartbeat after the time to live, and one who leaves at once', async () => {
    const now = Date.now()
    await heartbeatEntry(asAnna(), POSTS, postId, now)
    await heartbeatEntry(asBram(), POSTS, postId, now)
    // A heartbeat keeps Bram; Anna's last one runs out.
    await heartbeatEntry(asBram(), POSTS, postId, now + PRESENCE_TTL_MS - 1)
    expect(await entryPresence(asBram(), POSTS, postId, now + PRESENCE_TTL_MS - 1)).toEqual([{ id: anna.id, name: 'Anna' }])
    expect(await entryPresence(asBram(), POSTS, postId, now + PRESENCE_TTL_MS)).toEqual([])
    await heartbeatEntry(asAnna(), POSTS, postId, now + PRESENCE_TTL_MS)
    await leaveEntry(asAnna(), POSTS, postId, now + PRESENCE_TTL_MS)
    expect(await entryPresence(asBram(), POSTS, postId, now + PRESENCE_TTL_MS)).toEqual([])
    expect(await entryPresence(asAnna(), POSTS, postId, now + PRESENCE_TTL_MS)).toEqual([{ id: bram.id, name: 'Bram' }])
  })

  it('announces a member who joins or leaves, and every save, on the entry\'s own topic only', async () => {
    const other = (await createEntry(admin(), POSTS, { data: { title: 'Ander' } })).id
    const kinds = await heard(POSTS, postId)
    const elsewhere = await heard(POSTS, other)
    await heartbeatEntry(asAnna(), POSTS, postId)
    // A heartbeat of a member who is there already says nothing new.
    await heartbeatEntry(asAnna(), POSTS, postId)
    const current = await getEntry(asBram(), POSTS, postId)
    const entry = await saveEntry(asBram(), POSTS, postId, { data: { ...current.data, title: 'Nieuws, bijgewerkt' }, baseVersionId: current.meta.latestVersionId })
    await leaveEntry(asAnna(), POSTS, postId)
    await settle()
    expect(kinds).toEqual(['presence', 'saved', 'presence'])
    expect(elsewhere).toEqual([])
    // Who saved it, by name.
    expect(entry.meta.updatedBy).toBe(bram.id)
    expect(await entrySavedBy(asAnna(), POSTS, postId)).toEqual({ id: bram.id, name: 'Bram' })
  })

  it('says nothing of saves while an admin has the realtime feature switched off', async () => {
    setFeatureSwitch(['realtime'])
    const kinds = await heard(POSTS, postId)
    const current = await getEntry(asBram(), POSTS, postId)
    await saveEntry(asBram(), POSTS, postId, { data: { ...current.data, title: 'Stil' }, baseVersionId: current.meta.latestVersionId })
    await settle()
    expect(kinds).toEqual([])
  })

  it('shows presence only on entries of collections the member may read, checked on every call', async () => {
    const page = (await createEntry(admin(), PAGES, { data: { title: 'Over', slug: 'over' } })).id
    await expect(heartbeatEntry(asAnna('posts-reader'), PAGES, page)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(entryPresence(asAnna('posts-reader'), PAGES, page)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(entrySavedBy(asAnna('posts-reader'), PAGES, page)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(leaveEntry(asAnna('posts-reader'), PAGES, page)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Allowed on the posts; once the role no longer reads them, the next call is refused.
    await heartbeatEntry(asAnna('posts-reader'), POSTS, postId)
    await expect(heartbeatEntry(asAnna('nothing'), POSTS, postId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(entryPresence(asAnna('nothing'), POSTS, postId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('is for team members in person in the admin: never anonymous, a token, a plugin or core\'s own work', async () => {
    await expect(heartbeatEntry(context(null), POSTS, postId)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(entryPresence(context({ id: anna.id, role: 'editor', name: 'Anna' }, 'api'), POSTS, postId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(entryPresence(context({ id: anna.id, role: 'admin', name: 'Anna', automation: [`collections.${POSTS}.read`] }), POSTS, postId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(entryPresence(context({ id: SYSTEM_ACTOR_ID, role: 'plugin', name: 'plugin:entry-probe', plugin: 'entry-probe', uses: [`collections.${POSTS}.read`] }), POSTS, postId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(entryPresence(context({ id: SYSTEM_ACTOR_ID, role: 'system', name: 'core' }), POSTS, postId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('refuses an entry that does not exist or is in the trash', async () => {
    await expect(heartbeatEntry(asAnna(), POSTS, '6f1d8f4e-1111-4222-8333-444455556666')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(heartbeatEntry(asAnna(), POSTS, 'not-an-id')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await deleteEntry(admin(), POSTS, postId)
    await expect(entryPresence(asAnna(), POSTS, postId)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
