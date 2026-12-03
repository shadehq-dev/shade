import { eq, getTableName, sql } from 'drizzle-orm'
import { pgTable, uuid, type PgTable } from 'drizzle-orm/pg-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { coreRowTables, CROSS_OWNER, FEATURES } from '../../../exports/row-security.ts'
import { MAIN_TENANT, scopedDb } from '../../../kernel/data/scoped.ts'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import type { AnyPlugin } from '../../../kernel/plugins/define.ts'
import { pluginRowTables } from '../../../kernel/plugins/row-tables.ts'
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
    const owners = [...new Set(registeredCoreTables().flatMap(table => [table.owner, ...table.opened.map(opening => opening.to)])), 'plugin:probe'].sort()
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

  it('gives every table of core the policies its declarations say, as the committed snapshot does', async () => {
    const table = await decisionTable()
    expect(Object.keys(table).sort()).toEqual(registeredCoreTables().map(row => row.table).sort())
    await expect(`${JSON.stringify(table, null, 2)}\n`).toMatchFileSnapshot('./row-security.snapshot.json')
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

  it('leaves the search table open to every owner, its service guarding it', async () => {
    const search = coreRowTables().find(row => row.table === 'search_documents')!
    expect(search.unguarded).toMatch(/search/)
    expect(tablePolicySql(search)).toContain('create policy shade_unguarded on "public"."search_documents" for all using (true) with check (true)')
    expect(coreRowTables().filter(row => row.unguarded !== undefined).map(row => row.table)).toEqual(['search_documents'])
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

  // The plugin SDK's contactEmail, contactConfirmed and ownedByContact read `contacts` inside a plugin's statement: open
  // for select to a plugin whose tables refer to contacts, and to no other plugin.
  it('lets a plugin whose tables refer to contacts read them, and refuses one whose tables do not', async () => {
    const all = await import('../../../exports/tables-all.ts')
    const plugin = (name: string, refers: boolean) => ({
      name,
      db: { tables: { notes: pgTable(`${name.replaceAll('-', '_')}_notes`, { id: uuid('id').primaryKey(), ...(refers ? { contactId: uuid('contact_id').references(() => all.contacts.id) } : {}) }) } }
    }) as unknown as AnyPlugin
    const referring = pluginRowTables(plugin('rls-referring', true))
    const other = pluginRowTables(plugin('rls-other', false))
    expect(referring.find(row => row.table === 'contacts')).toMatchObject({ owner: 'contacts', opened: [{ to: 'plugin:rls-referring', verbs: ['select'] }] })
    expect(other.find(row => row.table === 'contacts')).toBeUndefined()
    await test.owner.insert(all.contacts).values({ email: 'plugin-reads@example.org' })
    const seen = async (owner: string) => (await test.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('shade.owner', ${owner}, true), set_config('shade.tenant', ${MAIN_TENANT}, true)`)
      return tx.execute<{ count: number }>(sql`select count(*)::int as count from contacts where email = 'plugin-reads@example.org'`)
    }))[0]!.count
    try {
      await applyRowSecurity(test.owner, [...registeredCoreTables(), ...referring, ...other])
      expect(await seen('plugin:rls-referring')).toBe(1)
      expect(await seen('plugin:rls-other')).toBe(0)
      expect(await seen('business')).toBe(1)
      expect(await refusal(scopedDb(test.db, { owner: 'plugin:rls-referring', tenant: MAIN_TENANT }).execute(sql`update contacts set email = email`))).toBe('')
      expect(await scopedDb(test.db, { owner: 'plugin:rls-referring', tenant: MAIN_TENANT }).execute(sql`update contacts set email = email returning id`)).toHaveLength(0)
      await applyRowSecurity(test.owner, registeredCoreTables())
      expect(await seen('plugin:rls-referring')).toBe(0)
    } finally {
      await applyRowSecurity(test.owner, registeredCoreTables())
      await test.owner.delete(all.contacts).where(eq(all.contacts.email, 'plugin-reads@example.org'))
    }
  })

  // The versions' purge runs a plugin's keptVersions query as content inside its DELETE: content reads the tables the
  // part names, for select, and none of a plugin without it.
  it('lets content read the tables a plugin names in its keptVersions, and refuses them without the declaration', async () => {
    const kept = pgTable('rls_kept_versions', { id: uuid('id').primaryKey() })
    const other = pgTable('rls_kept_other', { id: uuid('id').primaryKey() })
    const plugin = (declares: boolean) => ({
      name: 'rls-kept',
      db: { tables: { kept, other } },
      ...(declares ? { keptVersions: { tables: [kept], versions: () => sql`select null::text` } } : {})
    }) as unknown as AnyPlugin
    const declaring = pluginRowTables(plugin(true))
    expect(declaring.find(row => row.table === 'rls_kept_versions')!.opened).toContainEqual(expect.objectContaining({ to: 'content', verbs: ['select'] }))
    expect(declaring.find(row => row.table === 'rls_kept_other')!.opened.map(opening => opening.to)).toEqual(['plugins'])
    expect(pluginRowTables(plugin(false)).find(row => row.table === 'rls_kept_versions')!.opened.map(opening => opening.to)).toEqual(['plugins'])
    await test.owner.execute(sql`create table rls_kept_versions (id uuid primary key); create table rls_kept_other (id uuid primary key)`)
    await test.owner.execute(sql`insert into rls_kept_versions values (gen_random_uuid()); insert into rls_kept_other values (gen_random_uuid())`)
    const seen = async (table: string) => (await scopedDb(test.db, { owner: 'content', tenant: MAIN_TENANT }).execute<{ count: number }>(sql`select count(*)::int as count from ${sql.identifier(table)}`))[0]!.count
    try {
      await applyRowSecurity(test.owner, [...registeredCoreTables(), ...declaring])
      expect(await seen('rls_kept_versions')).toBe(1)
      expect(await seen('rls_kept_other')).toBe(0)
      expect(await scopedDb(test.db, { owner: 'content', tenant: MAIN_TENANT }).execute(sql`delete from rls_kept_versions returning id`)).toHaveLength(0)
      await applyRowSecurity(test.owner, [...registeredCoreTables(), ...pluginRowTables(plugin(false))])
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
    const notes = (opened: RowTable['opened']): RowTable => ({ table: 'rls_probe_notes', owner: 'plugin:probe', opened })
    const people: RowTable = { table: 'rls_probe_people', owner: 'accounts', opened: [] }
    const as = (owner: string) => scopedDb(test.db, { owner, tenant: MAIN_TENANT })

    beforeAll(async () => {
      await test.owner.execute(sql`create table rls_probe_people (id int primary key)`)
      await test.owner.execute(sql`create table rls_probe_notes (id int primary key, person int references rls_probe_people (id) on delete cascade)`)
      await test.owner.execute(sql`grant select, insert, update, delete on rls_probe_people, rls_probe_notes to shade_app`)
    })

    it('opens a table to another owner only for the verbs declared, and shuts it again when the declaration goes', async () => {
      await applyRowSecurity(test.owner, [...registeredCoreTables(), people, notes([{ to: 'plugins', verbs: ['select', 'delete'], why: 'the clean-up' }])])
      await as('accounts').execute(sql`insert into rls_probe_people values (1)`)
      await as('plugin:probe').execute(sql`insert into rls_probe_notes values (1, 1)`)
      expect(await as('plugins').execute(sql`select id from rls_probe_notes`)).toHaveLength(1)
      expect(await refusal(as('plugins').execute(sql`insert into rls_probe_notes values (2, 1)`))).toMatch(/row-level security/)
      expect(await as('content').execute(sql`select id from rls_probe_notes`)).toHaveLength(0)

      await applyRowSecurity(test.owner, [...registeredCoreTables(), people, notes([])])
      expect(await as('plugins').execute(sql`select id from rls_probe_notes`)).toHaveLength(0)
      expect(await as('plugin:probe').execute(sql`select id from rls_probe_notes`)).toHaveLength(1)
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
