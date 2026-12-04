import { eq, getTableName, sql } from 'drizzle-orm'
import { pgTable, uuid, type PgTable } from 'drizzle-orm/pg-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { coreRowTables, CROSS_OWNER, FEATURES } from '../../../exports/row-security.ts'
import { MAIN_TENANT, scopedDb } from '../../../kernel/data/scoped.ts'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import type { AnyModule } from '../../../kernel/modules/define.ts'
import { moduleRowTables, moduleViewReaders } from '../../../kernel/modules/row-tables.ts'
import { ACCOUNT_ADDRESSES, NARROW_VIEWS, narrowViewSql } from '../../../kernel/upgrades/narrow-views.ts'
import { applyRowSecurity, assertRowSecurity, registeredCoreTables, ROW_VERBS, rowSecurityProblems, tablePolicySql, type RowTable } from '../../../kernel/upgrades/row-security.ts'

/*
 * Row-level security (decision 0019 point 8.2): every table its owner's alone, opened only by a declaration, and checked
 * by Postgres for the running role whatever the code does. The row-level decision table below is read from the policies
 * the template database holds, owner by owner: the snapshot beside this file is committed, and a change that moves it
 * changes which module may touch which table, and says so in its pull request.
 */

/** What Postgres answered a statement drizzle wraps: the cause's message, or '' when it went through. */
async function refusal(statement: Promise<unknown>): Promise<string> {
  try {
    await statement
    return ''
  } catch (error) {
    return error instanceof Error && error.cause instanceof Error ? error.cause.message : String(error)
  }
}

describe('row-level security', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })

  /** Every table's verbs and the owners each passes, as Postgres evaluates the policies the template holds. */
  async function decisionTable(): Promise<Record<string, Record<string, string[]>>> {
    const policies = await test.owner.execute<{ table: string, verb: string, expr: string }>(sql`
      select c.relname as table, p.polcmd as verb, coalesce(pg_get_expr(p.polwithcheck, p.polrelid), pg_get_expr(p.polqual, p.polrelid)) as expr
      from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' order by c.relname, p.polname`)
    const verbs: Record<string, string[]> = { 'r': ['select'], 'a': ['insert'], 'w': ['update'], 'd': ['delete'], '*': [...ROW_VERBS] }
    const owners = [...new Set(registeredCoreTables().flatMap(table => [table.owner, ...table.opened.map(opening => opening.to)])), 'package:probe'].sort()
    const table: Record<string, Record<string, string[]>> = {}
    for (const owner of owners) {
      const answers = await test.db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('shade.owner', ${owner}, true), set_config('shade.tenant', ${MAIN_TENANT}, true)`)
        const [row] = await tx.execute<{ answers: boolean[] }>(sql.raw(`select array[${policies.map(policy => `(${policy.expr})`).join(', ')}]::boolean[] as answers`))
        return row!.answers
      })
      policies.forEach((policy, index) => {
        if (!answers[index]) return
        for (const verb of verbs[policy.verb]!) ((table[policy.table] ??= {})[verb] ??= []).push(owner)
      })
    }
    return Object.fromEntries(Object.entries(table).map(([name, byVerb]) => [name, Object.fromEntries(ROW_VERBS.filter(verb => byVerb[verb]).map(verb => [verb, byVerb[verb]!]))]))
  }

  /** The narrow views of accounts (`kernel/upgrades/narrow-views.ts`): the columns each shows, its barrier and the owners it shows rows to. */
  async function narrowViews(): Promise<Record<string, { columns: string[], securityBarrier: boolean, select: string[] }>> {
    const rows = await test.owner.execute<{ view: string, columns: string[], options: string[] | null, definition: string }>(sql`
      select c.relname as view, c.reloptions as options, pg_get_viewdef(c.oid) as definition,
        (select array_agg(a.attname::text order by a.attnum) from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as columns
      from pg_class c where c.relkind = 'v' and c.relnamespace = 'public'::regnamespace and c.relname in ${NARROW_VIEWS.map(view => view.view)}
      order by c.relname`)
    return Object.fromEntries(rows.map(row => [`${row.view} (view)`, {
      columns: row.columns,
      securityBarrier: (row.options ?? []).includes('security_barrier=true'),
      select: [...row.definition.matchAll(/'(package:[a-z0-9-]+)'/g)].map(match => match[1]!)
    }]))
  }

  it('gives every table of core the policies its declarations say, and the narrow views theirs, as the committed snapshot does', async () => {
    const table = await decisionTable()
    expect(Object.keys(table).sort()).toEqual(registeredCoreTables().map(row => row.table).sort())
    const views = await narrowViews()
    expect(Object.keys(views)).toEqual(NARROW_VIEWS.map(view => `${view.view} (view)`).sort())
    await expect(`${JSON.stringify({ ...table, ...views }, null, 2)}\n`).toMatchFileSnapshot('./row-security.snapshot.json')
  })

  it('leaves no table of the schema without row-level security', async () => {
    expect(await rowSecurityProblems(test.db)).toEqual([])
    await expect(assertRowSecurity(test.db, registeredCoreTables().map(row => row.table))).resolves.toBeUndefined()
  })

  it('lets an unscoped statement and another tenant see and write nothing, and the running role not write the migration history', async () => {
    expect(await test.db.execute(sql`select * from module_switches`)).toHaveLength(0)
    expect(await refusal(test.db.execute(sql`insert into module_switches (name, enabled) values ('content', true)`))).toMatch(/row-level security/)
    const kernel = scopedDb(test.db, { owner: 'kernel', tenant: MAIN_TENANT })
    await kernel.execute(sql`insert into module_switches (name, enabled) values ('content', true)`)
    expect(await kernel.execute(sql`select * from module_switches`)).toHaveLength(1)
    expect(await test.db.execute(sql`select * from module_switches`)).toHaveLength(0)
    // The handle refuses another tenant; sent by hand, Postgres does.
    expect(() => scopedDb(test.db, { owner: 'kernel', tenant: 'other' })).toThrow(/unknown tenant/)
    const other = await test.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('shade.owner', 'kernel', true), set_config('shade.tenant', 'other', true)`)
      return tx.execute(sql`select * from module_switches`)
    })
    expect(other).toHaveLength(0)
    expect((await test.db.execute(sql`select count(*)::int as rows from drizzle.__drizzle_migrations`))[0]).toMatchObject({ rows: expect.any(Number) })
    expect(await refusal(test.db.execute(sql`insert into drizzle.__drizzle_migrations (hash, created_at) values ('x', 1)`))).toMatch(/row-level security|permission denied/)
    await test.owner.execute(sql`delete from module_switches`)
  })

  it('leaves the search table open to every owner for reading, its service guarding it, and writable by search alone', async () => {
    const search = coreRowTables().find(row => row.table === 'search_documents')!
    expect(search.unguarded).toMatch(/search/)
    expect(tablePolicySql(search)).toContain('create policy shade_unguarded on "public"."search_documents" for select using (true)')
    expect(coreRowTables().filter(row => row.unguarded !== undefined).map(row => row.table)).toEqual(['search_documents'])
    const insert = (owner: string) => scopedDb(test.db, { owner, tenant: MAIN_TENANT }).execute(sql`
      insert into search_documents (collection, entry_id, language, kind, parts, vector, fingerprint, entry_at)
      values ('rls-probe', ${owner}, 'en', 'working', '[]'::jsonb, ''::tsvector, 'f', now())`)
    const count = async (owner: string) => (await scopedDb(test.db, { owner, tenant: MAIN_TENANT })
      .execute<{ count: number }>(sql`select count(*)::int as count from search_documents where collection = 'rls-probe'`))[0]!.count
    try {
      expect(await refusal(insert('package:probe'))).toMatch(/row-level security/)
      expect(await refusal(insert('search'))).toBe('')
      expect(await count('package:probe')).toBe(1)
      expect(await scopedDb(test.db, { owner: 'package:probe', tenant: MAIN_TENANT }).execute(sql`delete from search_documents where collection = 'rls-probe' returning id`)).toHaveLength(0)
      expect(await scopedDb(test.db, { owner: 'content', tenant: MAIN_TENANT }).execute(sql`update search_documents set title = 'x' where collection = 'rls-probe' returning id`)).toHaveLength(0)
      expect(await count('search')).toBe(1)
    } finally {
      await test.owner.execute(sql`delete from search_documents where collection = 'rls-probe'`)
    }
  })

  // Each read between core's owners (CROSS_OWNER): its reader may select the table's rows with the declaration, and
  // not one row without it. The table's own owner still may, either way.
  it('lets each declared reader between core\'s owners read the table, and refuses it when the declaration goes', async () => {
    const all = await import('../../../exports/tables-all.ts')
    await test.owner.insert(all.contacts).values({ email: 'cross@example.org' })
    await test.owner.insert(all.emailSuppressions).values({ address: 'cross@example.org', reason: 'manual', source: 'admin' })
    const seen = async (owner: string, table: string) => (await test.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('shade.owner', ${owner}, true), set_config('shade.tenant', ${MAIN_TENANT}, true)`)
      return tx.execute<{ count: number }>(sql.raw(`select count(*)::int as count from "${table}"`))
    }))[0]!.count
    const owners = new Map(coreRowTables().map(row => [row.table, row.owner]))
    expect(CROSS_OWNER.map(entry => `${entry.table} → ${entry.to}: ${entry.verbs.join(', ')}`)).toEqual(['contacts → business: select', 'emailSuppressions → business: select'])
    try {
      for (const entry of CROSS_OWNER) {
        const name = getTableName((all as unknown as Record<string, PgTable>)[entry.table]!)
        await applyRowSecurity(test.owner, coreRowTables())
        expect(await seen(entry.to, name), `${entry.to} reads ${name}`).toBe(1)
        await applyRowSecurity(test.owner, coreRowTables(FEATURES, CROSS_OWNER.filter(other => other !== entry)))
        expect(await seen(entry.to, name), `${entry.to} reads ${name} without the declaration`).toBe(0)
        expect(await seen(owners.get(name)!, name), `${owners.get(name)} reads its own ${name}`).toBe(1)
      }
    } finally {
      await applyRowSecurity(test.owner, registeredCoreTables())
    }
  })

  // The step takes ACCESS EXCLUSIVE on every table it writes policies for: a start whose step would write what the last
  // one wrote skips it, a hand-made change to a policy or a view is written over again, and two steps never overlap.
  describe('when it runs', () => {
    /** Every policy's id on `contacts`: a policy made anew gets another. */
    const policyIds = async () => (await test.owner.execute<{ oid: string }>(sql`select oid::text from pg_policy where polrelid = 'public.contacts'::regclass order by oid`)).map(row => row.oid)
    const applied = async () => (await test.owner.execute<{ hash: string }>(sql`select hash from row_security_applied`)).map(row => row.hash)

    it('skips the step when it would write what it last wrote, and writes again what was changed by hand', async () => {
      await applyRowSecurity(test.owner, registeredCoreTables())
      const [hash] = await applied()
      expect(hash).toMatch(/^[0-9a-f]{64}$/)
      const before = await policyIds()
      await applyRowSecurity(test.owner, registeredCoreTables())
      expect(await policyIds()).toEqual(before)
      await test.owner.execute(sql`drop policy shade_select on contacts`)
      await applyRowSecurity(test.owner, registeredCoreTables())
      expect(await policyIds()).toHaveLength(before.length)
      expect(await applied()).toEqual([hash])
      await test.owner.execute(sql`alter policy shade_delete on contacts using (true)`)
      await applyRowSecurity(test.owner, registeredCoreTables())
      expect((await test.owner.execute<{ expr: string }>(sql`select pg_get_expr(polqual, polrelid) as expr from pg_policy where polrelid = 'public.contacts'::regclass and polname = 'shade_delete'`))[0]!.expr).not.toBe('true')
      expect(await applied()).toEqual([hash])
    })

    it('waits for a step under way, and gives up on a table lock it cannot get in time', async () => {
      let release!: () => void
      const held = new Promise<void>(resolve => void (release = resolve))
      let locked!: () => void
      const taken = new Promise<void>(resolve => void (locked = resolve))
      const holder = test.owner.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('shade:row-security'))`)
        locked()
        await held
      })
      await taken
      let done = false
      const step = applyRowSecurity(test.owner, registeredCoreTables(), [{ view: 'accounts_for_packages', reader: 'package:probe' }]).then(() => void (done = true))
      await new Promise(resolve => setTimeout(resolve, 500))
      expect(done).toBe(false)
      release()
      await holder
      await step
      expect(done).toBe(true)
      // A reader holding a table: the step stops at its lock timeout rather than queue every statement behind it.
      let stop!: () => void
      const reading = new Promise<void>(resolve => void (stop = resolve))
      let opened!: () => void
      const open = new Promise<void>(resolve => void (opened = resolve))
      const reader = test.owner.transaction(async (tx) => {
        await tx.execute(sql`lock table contacts in access share mode`)
        opened()
        await reading
      })
      await open
      try {
        await expect(applyRowSecurity(test.owner, registeredCoreTables())).rejects.toThrow()
      } finally {
        stop()
        await reader
      }
      await applyRowSecurity(test.owner, registeredCoreTables())
    }, 30_000)
  })

  // The module SDK's contactEmail, contactConfirmed and ownedByContact read `contacts` inside a module's statement: open
  // for select to a module whose tables refer to contacts, and to no other module.
  it('lets a plugin whose tables refer to contacts read them, and refuses one whose tables do not', async () => {
    const all = await import('../../../exports/tables-all.ts')
    const plugin = (name: string, refers: boolean) => ({
      name,
      db: { tables: { notes: pgTable(`${name.replaceAll('-', '_')}_notes`, { id: uuid('id').primaryKey(), ...(refers ? { contactId: uuid('contact_id').references(() => all.contacts.id) } : {}) }) } }
    }) as unknown as AnyModule
    const referring = moduleRowTables(plugin('rls-referring', true))
    const other = moduleRowTables(plugin('rls-other', false))
    expect(referring.find(row => row.table === 'contacts')).toMatchObject({ owner: 'contacts', opened: [{ to: 'package:rls-referring', verbs: ['select'] }] })
    expect(other.find(row => row.table === 'contacts')).toBeUndefined()
    await test.owner.insert(all.contacts).values({ email: 'plugin-reads@example.org' })
    const seen = async (owner: string) => (await test.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('shade.owner', ${owner}, true), set_config('shade.tenant', ${MAIN_TENANT}, true)`)
      return tx.execute<{ count: number }>(sql`select count(*)::int as count from contacts where email = 'plugin-reads@example.org'`)
    }))[0]!.count
    try {
      await applyRowSecurity(test.owner, [...registeredCoreTables(), ...referring, ...other])
      expect(await seen('package:rls-referring')).toBe(1)
      expect(await seen('package:rls-other')).toBe(0)
      expect(await seen('business')).toBe(1)
      expect(await refusal(scopedDb(test.db, { owner: 'package:rls-referring', tenant: MAIN_TENANT }).execute(sql`update contacts set email = email`))).toBe('')
      expect(await scopedDb(test.db, { owner: 'package:rls-referring', tenant: MAIN_TENANT }).execute(sql`update contacts set email = email returning id`)).toHaveLength(0)
      await applyRowSecurity(test.owner, registeredCoreTables())
      expect(await seen('package:rls-referring')).toBe(0)
    } finally {
      await applyRowSecurity(test.owner, registeredCoreTables())
      await test.owner.delete(all.contacts).where(eq(all.contacts.email, 'plugin-reads@example.org'))
    }
  })

  // The module SDK's ownedBy(column, { email }) and ownedByOrganisation read an account's id and an organisation's members
  // inside a module's statement, through two narrow views: rows for a module whose tables refer to accounts or
  // organisations, none for any other owner, and never `accounts` or `organisation_members` themselves.
  it('shows the narrow views of accounts to a plugin whose tables refer to them, and nothing else to anyone', async () => {
    const all = await import('../../../exports/tables-all.ts')
    const { notInTrash, ownedBy, ownedByOrganisation } = await import('../../../module-sdk/server.ts')
    const plugin = (name: string, refers: 'account' | 'organisation' | null) => ({
      name,
      db: {
        tables: {
          notes: pgTable(`${name.replaceAll('-', '_')}_notes`, {
            id: uuid('id').primaryKey(),
            ...(refers === 'account' ? { accountId: uuid('account_id').references(() => all.accounts.id) } : {}),
            ...(refers === 'organisation' ? { organisationId: uuid('organisation_id').references(() => all.organisations.id) } : {})
          })
        }
      }
    }) as unknown as AnyModule
    const withPages = { name: 'rls-pages', db: { collectionTables: { pages: { main: pgTable('rls_pages_main', { id: uuid('id').primaryKey() }) } } } } as unknown as AnyModule
    expect(moduleViewReaders(plugin('rls-accounts', 'account'))).toEqual([{ view: 'accounts_for_packages', reader: 'package:rls-accounts' }, { view: 'organisation_members_for_packages', reader: 'package:rls-accounts' }])
    expect(moduleViewReaders(plugin('rls-organisations', 'organisation')).map(each => each.reader)).toEqual(['package:rls-organisations', 'package:rls-organisations'])
    expect(moduleViewReaders(plugin('rls-none', null))).toEqual([])
    expect(moduleViewReaders(withPages)).toEqual([{ view: 'entry_trash_for_packages', reader: 'package:rls-pages' }])
    // No policy on the tables themselves for any module.
    for (const name of ['rls-accounts', 'rls-organisations', 'rls-none']) {
      const refers = name === 'rls-none' ? null : name === 'rls-accounts' ? 'account' : 'organisation'
      expect(moduleRowTables(plugin(name, refers)).map(row => row.table)).not.toEqual(expect.arrayContaining(['accounts']))
      expect(moduleRowTables(plugin(name, refers)).map(row => row.table)).not.toEqual(expect.arrayContaining(['organisation_members']))
    }
    const [account] = await test.owner.insert(all.accounts).values({ email: 'narrow-view@example.org', name: 'Narrow' }).returning({ id: all.accounts.id })
    const [organisation] = await test.owner.insert(all.organisations).values({ name: 'Narrow view' }).returning({ id: all.organisations.id })
    await test.owner.insert(all.organisationMembers).values({ organisationId: organisation!.id, accountId: account!.id, rank: 'owner' })
    await test.owner.insert(all.entryTrash).values({ collection: 'rls-pages', entryId: account!.id, title: 'Trashed' })
    const as = (owner: string) => scopedDb(test.db, { owner, tenant: MAIN_TENANT })
    const column = uuid('owner_id')
    const condition = (where: ReturnType<typeof sql>) => sql`select count(*)::int as count from (values (${account!.id}::uuid), (${organisation!.id}::uuid)) as rls_probe_owned(owner_id) where ${where}`
    const count = async (owner: string, query: ReturnType<typeof sql>) => (await as(owner).execute<{ count: number }>(query))[0]!.count
    const probe = pgTable('rls_probe_owned', { ownerId: column })
    try {
      await applyRowSecurity(test.owner, registeredCoreTables(), [plugin('rls-accounts', 'account'), plugin('rls-organisations', 'organisation'), withPages].flatMap(moduleViewReaders))
      // A referring module's conditions work.
      expect(await count('package:rls-accounts', condition(ownedBy(probe.ownerId, { email: 'Narrow-View@example.org' })))).toBe(1)
      expect(await count('package:rls-organisations', condition(ownedByOrganisation(probe.ownerId, { email: 'narrow-view@example.org' })))).toBe(1)
      expect(await count('package:rls-organisations', condition(ownedByOrganisation(probe.ownerId, { id: account!.id, roles: [{ role: 'x', abilities: ['notes.read'], scope: organisation!.id }] }, 'notes.read')))).toBe(1)
      // A module whose tables don't refer to them, and core's other owners, see no rows.
      for (const owner of ['package:rls-none', 'content', 'business']) {
        expect(await count(owner, condition(ownedBy(probe.ownerId, { email: 'narrow-view@example.org' }))), owner).toBe(0)
        expect(await count(owner, sql`select count(*)::int as count from organisation_members_for_packages`), owner).toBe(0)
      }
      // A module with collections sees the trash's ids through its view, and leaves trashed entries out; one without sees none.
      expect(await count('package:rls-pages', condition(notInTrash('rls-pages', probe.ownerId)))).toBe(1)
      expect(await count('package:rls-accounts', condition(notInTrash('rls-pages', probe.ownerId)))).toBe(2)
      expect(await count('package:rls-pages', sql`select count(*)::int as count from entry_trash`)).toBe(0)
      // The tables themselves stay closed to every module.
      for (const owner of ['package:rls-accounts', 'package:rls-organisations']) {
        expect(await count(owner, sql`select count(*)::int as count from accounts`), owner).toBe(0)
        expect(await count(owner, sql`select count(*)::int as count from organisation_members`), owner).toBe(0)
      }
      // The views show their two columns and nothing else, and nobody but their owner writes through them.
      const columns = await test.db.execute<{ view: string, column: string }>(sql`
        select table_name as view, column_name as column from information_schema.columns
        where table_schema = 'public' and table_name in ('accounts_for_packages', 'organisation_members_for_packages', 'entry_trash_for_packages') order by table_name, ordinal_position`)
      expect(columns.map(row => `${row.view}.${row.column}`)).toEqual(['accounts_for_packages.id', 'accounts_for_packages.email', 'entry_trash_for_packages.collection', 'entry_trash_for_packages.entry_id', 'organisation_members_for_packages.organisation_id', 'organisation_members_for_packages.account_id'])
      expect(await refusal(as('package:rls-pages').execute(sql`delete from entry_trash_for_packages`))).toMatch(/permission denied/)
      expect(await refusal(as('package:rls-accounts').execute(sql`select password from accounts_for_packages`))).toMatch(/does not exist/)
      expect(await refusal(as('package:rls-accounts').execute(sql`update accounts_for_packages set email = email`))).toMatch(/permission denied/)
      expect(await refusal(as('package:rls-organisations').execute(sql`delete from organisation_members_for_packages`))).toMatch(/permission denied/)
      // The accounts module still reads its own rows and columns.
      expect(await count('accounts', sql`select count(*)::int as count from accounts where email = 'narrow-view@example.org' and name = 'Narrow'`)).toBe(1)
      expect(await count('accounts', sql`select count(*)::int as count from organisation_members where account_id = ${account!.id}`)).toBe(1)
      // Applied without readers, as for core alone, the views show rows to nobody.
      await applyRowSecurity(test.owner, registeredCoreTables())
      expect(await count('package:rls-accounts', condition(ownedBy(probe.ownerId, { email: 'narrow-view@example.org' })))).toBe(0)
      expect(() => narrowViewSql(ACCOUNT_ADDRESSES, ['content'])).toThrow(/no plugin/)
    } finally {
      await applyRowSecurity(test.owner, registeredCoreTables())
      await test.owner.delete(all.entryTrash).where(eq(all.entryTrash.collection, 'rls-pages'))
      await test.owner.delete(all.organisations).where(eq(all.organisations.id, organisation!.id))
      await test.owner.delete(all.accounts).where(eq(all.accounts.id, account!.id))
    }
  })

  // The versions' purge runs a module's keptVersions query as content inside its DELETE: content reads the tables the
  // part names, for select, and none of a module without it.
  it('lets content read the tables a plugin names in its keptVersions, and refuses them without the declaration', async () => {
    const kept = pgTable('rls_kept_versions', { id: uuid('id').primaryKey() })
    const other = pgTable('rls_kept_other', { id: uuid('id').primaryKey() })
    const plugin = (declares: boolean) => ({
      name: 'rls-kept',
      db: { tables: { kept, other } },
      ...(declares ? { keptVersions: { tables: [kept], versions: () => sql`select null::text` } } : {})
    }) as unknown as AnyModule
    const declaring = moduleRowTables(plugin(true))
    expect(declaring.find(row => row.table === 'rls_kept_versions')!.opened).toContainEqual(expect.objectContaining({ to: 'content', verbs: ['select'] }))
    expect(declaring.find(row => row.table === 'rls_kept_other')!.opened.map(opening => opening.to)).toEqual(['packages'])
    expect(moduleRowTables(plugin(false)).find(row => row.table === 'rls_kept_versions')!.opened.map(opening => opening.to)).toEqual(['packages'])
    await test.owner.execute(sql`create table rls_kept_versions (id uuid primary key); create table rls_kept_other (id uuid primary key)`)
    await test.owner.execute(sql`insert into rls_kept_versions values (gen_random_uuid()); insert into rls_kept_other values (gen_random_uuid())`)
    const seen = async (table: string) => (await scopedDb(test.db, { owner: 'content', tenant: MAIN_TENANT }).execute<{ count: number }>(sql`select count(*)::int as count from ${sql.identifier(table)}`))[0]!.count
    try {
      await applyRowSecurity(test.owner, [...registeredCoreTables(), ...declaring])
      expect(await seen('rls_kept_versions')).toBe(1)
      expect(await seen('rls_kept_other')).toBe(0)
      expect(await scopedDb(test.db, { owner: 'content', tenant: MAIN_TENANT }).execute(sql`delete from rls_kept_versions returning id`)).toHaveLength(0)
      await applyRowSecurity(test.owner, [...registeredCoreTables(), ...moduleRowTables(plugin(false))])
      expect(await seen('rls_kept_versions')).toBe(0)
    } finally {
      await test.owner.execute(sql`drop table if exists rls_kept_versions; drop table if exists rls_kept_other`)
      await applyRowSecurity(test.owner, registeredCoreTables())
    }
  })

  it('gives every table core exports an owner, and refuses a part that opens a table not its own', () => {
    const tables = coreRowTables()
    expect(new Set(tables.map(row => row.table)).size).toBe(tables.length)
    const media = FEATURES.media!
    expect(() => coreRowTables({ ...FEATURES, media: { ...media, policies: [{ table: 'auditLog', to: 'content', verbs: ['select'], why: 'x' }] } })).toThrow(/media opens auditLog, which is not one of its tables/)
    expect(() => coreRowTables({ ...FEATURES, media: { ...media, tables: [] } })).toThrow(/no part lists/)
  })

  describe('on tables of its own', () => {
    const notes = (opened: RowTable['opened']): RowTable => ({ table: 'rls_probe_notes', owner: 'package:probe', opened })
    const people: RowTable = { table: 'rls_probe_people', owner: 'accounts', opened: [] }
    const as = (owner: string) => scopedDb(test.db, { owner, tenant: MAIN_TENANT })

    beforeAll(async () => {
      await test.owner.execute(sql`create table rls_probe_people (id int primary key)`)
      await test.owner.execute(sql`create table rls_probe_notes (id int primary key, person int references rls_probe_people (id) on delete cascade)`)
      await test.owner.execute(sql`grant select, insert, update, delete on rls_probe_people, rls_probe_notes to shade_app`)
    })

    it('opens a table to another owner only for the verbs declared, and shuts it again when the declaration goes', async () => {
      await applyRowSecurity(test.owner, [...registeredCoreTables(), people, notes([{ to: 'packages', verbs: ['select', 'delete'], why: 'the clean-up' }])])
      await as('accounts').execute(sql`insert into rls_probe_people values (1)`)
      await as('package:probe').execute(sql`insert into rls_probe_notes values (1, 1)`)
      expect(await as('packages').execute(sql`select id from rls_probe_notes`)).toHaveLength(1)
      expect(await refusal(as('packages').execute(sql`insert into rls_probe_notes values (2, 1)`))).toMatch(/row-level security/)
      expect(await as('content').execute(sql`select id from rls_probe_notes`)).toHaveLength(0)

      await applyRowSecurity(test.owner, [...registeredCoreTables(), people, notes([])])
      expect(await as('packages').execute(sql`select id from rls_probe_notes`)).toHaveLength(0)
      expect(await as('package:probe').execute(sql`select id from rls_probe_notes`)).toHaveLength(1)
    })

    it('still erases a plugin\'s rows through a cascading foreign key when their account goes', async () => {
      await applyRowSecurity(test.owner, [...registeredCoreTables(), people, notes([])])
      await as('accounts').execute(sql`delete from rls_probe_people where id = 1`)
      expect(await test.owner.execute(sql`select id from rls_probe_notes`)).toHaveLength(0)
    })

    it('keeps a table nobody declared shut to the running role, and refuses a declaration that contradicts itself', async () => {
      await applyRowSecurity(test.owner, registeredCoreTables())
      await test.owner.execute(sql`insert into rls_probe_people values (3)`)
      expect(await as('accounts').execute(sql`select id from rls_probe_people`)).toHaveLength(1)
      await test.owner.execute(sql`create table rls_probe_loose (id int)`)
      await test.owner.execute(sql`grant select on rls_probe_loose to shade_app`)
      await test.owner.execute(sql`insert into rls_probe_loose values (1)`)
      await applyRowSecurity(test.owner, registeredCoreTables())
      expect(await as('kernel').execute(sql`select id from rls_probe_loose`)).toHaveLength(0)
      await expect(applyRowSecurity(test.owner, [people, { ...people, owner: 'team' }])).rejects.toThrow(/two owners/)
      await expect(applyRowSecurity(test.owner, [{ ...people, opened: [{ to: 'accounts', verbs: ['select'], why: 'x' }] }])).rejects.toThrow(/its own owner/)
      await expect(applyRowSecurity(test.owner, [{ ...people, opened: [{ to: 'team', verbs: ['select'], why: ' ' }] }])).rejects.toThrow(/no reason/)
    })
  })
})
