import { sql } from 'drizzle-orm'
import { PgTransaction, pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { afterCommit, forModule, inReadOnlyTransaction, inTransaction, moduleCallback, rootContext, withDb, type ServiceContext } from '../../../kernel/context.ts'
import { isReadOnlyTransaction, KERNEL_OWNER, MAIN_TENANT, scopeCheckSql, scopedDb, scopeOf } from '../../../kernel/data/scoped.ts'
import { moduleData } from '../../../kernel/data/module-data.ts'
import type { Database, DbOrTx, Tx } from '../../../kernel/db/client.ts'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'

type TransactionConfig = NonNullable<Parameters<Database['transaction']>[1]>

/** A transaction opened on `db` with options, as a service holding `DbOrTx` opens it (a transaction's own type takes none). */
const nested = <T>(db: DbOrTx, work: (tx: Tx) => Promise<T>, config: TransactionConfig): Promise<T> => db.transaction(work, config)
describe('the scoped database handle', () => {
  let test: TestDatabase

  beforeEach(async () => {
    test = await createTestDatabase()
    await test.owner.execute(sql`create table notes (text text not null)`)
  })
  afterEach(async () => {
    await test.drop()
  })

  const as = (owner: string, db: DbOrTx = test.db) => scopedDb(db, { owner, tenant: MAIN_TENANT })
  /** The settings a statement on `db` sees. */
  const seen = async (db: DbOrTx) => {
    const [row] = await db.execute<{ owner: string | null, tenant: string | null }>(sql`select current_setting('shade.owner', true) as owner, current_setting('shade.tenant', true) as tenant`)
    return row!
  }
  const owner = async (db: DbOrTx) => (await seen(db)).owner
  /** Connections of this database left inside a transaction. */
  const leftOpen = async () => {
    const [row] = await test.owner.execute<{ open: number }>(sql`select count(*)::int as open from pg_stat_activity where datname = current_database() and state like 'idle in transaction%'`)
    return row!.open
  }
  /** What a statement's failure says: drizzle wraps the driver's error ("Failed query: …") with it as the cause. */
  const failure = async (running: Promise<unknown>) => {
    const error = await running.then(() => undefined, (error: unknown) => error as Error & { cause?: Error })
    return String(error?.cause?.message ?? error?.message)
  }
  const notes = async () => (await test.owner.execute<{ text: string }>(sql`select text from notes order by text`)).map(row => row.text)

  it('runs a statement outside a transaction with its owner and tenant, and leaves the pool as it was', async () => {
    expect(await seen(as('content'))).toEqual({ owner: 'content', tenant: 'main' })
    expect(await seen(as('package:shop'))).toEqual({ owner: 'package:shop', tenant: 'main' })
    // Set for the statement's own transaction only: the raw handle on the same connections sees nothing.
    expect(await owner(test.db)).toBeFalsy()
    expect(await leftOpen()).toBe(0)
  })

  it('keeps the owner in a transaction, and switches it for a statement of another owner on it', async () => {
    const kernel = as(KERNEL_OWNER)
    await kernel.transaction(async (tx) => {
      expect(tx).toBeInstanceOf(PgTransaction)
      expect(scopeOf(tx)).toEqual({ owner: 'kernel', tenant: 'main' })
      expect(await owner(tx)).toBe('kernel')
      await tx.execute(sql`insert into notes values ('one')`)
      expect(await owner(as('package:shop', tx))).toBe('package:shop')
      expect(await owner(tx)).toBe('kernel')
      // The same transaction: what one owner wrote, the other reads before the commit.
      expect(await as('content', tx).execute(sql`select count(*)::int as n from notes`)).toEqual([{ n: 1 }])
    })
    expect(await notes()).toEqual(['one'])
  })

  it('rolls back what the work wrote when it fails, and the connection leaves the transaction', async () => {
    await expect(as('content').transaction(async (tx) => {
      await tx.execute(sql`insert into notes values ('gone')`)
      throw new Error('the change failed')
    })).rejects.toThrow('the change failed')
    expect(await notes()).toEqual([])
    expect(await leftOpen()).toBe(0)
  })

  it('sends the owner again after a savepoint that set it rolled back', async () => {
    await as(KERNEL_OWNER).transaction(async (tx) => {
      expect(await owner(tx)).toBe('kernel')
      await expect(tx.transaction(async (inner) => {
        // The module's owner is set inside the savepoint, and its rollback undoes it: the transaction is the kernel's again.
        expect(await owner(as('package:shop', inner))).toBe('package:shop')
        throw new Error('no')
      })).rejects.toThrow('no')
      expect(await owner(as('package:shop', tx))).toBe('package:shop')
      expect(await owner(tx)).toBe('kernel')
    })
    // A savepoint as the transaction's first statement: its rollback leaves no settings at all.
    await as(KERNEL_OWNER).transaction(async (tx) => {
      await expect(tx.transaction(async (inner) => {
        expect(await owner(inner)).toBe('kernel')
        throw new Error('no')
      })).rejects.toThrow('no')
      expect(await owner(tx)).toBe('kernel')
    })
    // A savepoint that holds keeps what was set in it.
    await as(KERNEL_OWNER).transaction(async (tx) => {
      await tx.transaction(async inner => void await owner(as('package:shop', inner)))
      expect(await owner(as('package:shop', tx))).toBe('package:shop')
      expect(await owner(tx)).toBe('kernel')
    })
  })

  it('a failed statement inside a savepoint leaves the transaction usable once it rolled back', async () => {
    await as('content').transaction(async (tx) => {
      await tx.execute(sql`insert into notes values ('kept')`)
      await expect(tx.transaction(async (inner) => {
        await inner.execute(sql`insert into notes values ('gone')`)
        await inner.execute(sql`select 1 / 0`)
      })).rejects.toThrow()
      expect(await owner(tx)).toBe('content')
    })
    expect(await notes()).toEqual(['kept'])
  })

  it('carries the scope through inTransaction, a nested one, forModule and withDb', async () => {
    const ctx = rootContext(test.db, 'test')
    expect(scopeOf(ctx.db)).toEqual({ owner: 'kernel', tenant: 'main' })
    await inTransaction(ctx, async (txCtx) => {
      expect(await owner(txCtx.db)).toBe('kernel')
      await inTransaction(forModule(txCtx, 'shop'), async (inner) => {
        expect(await owner(inner.db)).toBe('package:shop')
        expect(await owner(withDb(inner, txCtx.db).db)).toBe('package:shop')
      })
      expect(await owner(txCtx.db)).toBe('kernel')
    })
    // withDb on a transaction opened elsewhere (the raw handle's): the context's scope with every statement.
    const plugin = forModule(ctx, 'shop')
    await test.db.transaction(async (tx) => {
      const onTx = withDb(plugin, tx)
      expect(await owner(onTx.db)).toBe('package:shop')
      expect(await owner(withDb(ctx, tx).db)).toBe('kernel')
      expect(await owner(onTx.db)).toBe('package:shop')
      await onTx.db.transaction(async inner => expect(await owner(inner)).toBe('package:shop'))
    })
    // A context no one scoped (a request's, for now) keeps the handle it is given.
    const raw = { db: test.db, actor: null, via: 'test' } as unknown as ServiceContext
    expect(scopeOf(withDb(raw, test.db).db)).toBeUndefined()
  })

  it('leaves afterCommit as it was: steps run once the scoped transaction committed, and never when it rolled back', async () => {
    const ctx = forModule(rootContext(test.db, 'test'), 'shop')
    const told: string[][] = []
    await inTransaction(ctx, async (txCtx) => {
      await txCtx.db.execute(sql`insert into notes values ('order')`)
      await afterCommit(txCtx, async () => void told.push(await notes()))
      await inTransaction(txCtx, async inner => afterCommit(inner, async () => void told.push(['savepoint'])))
      expect(told).toEqual([])
    })
    expect(told).toEqual([['order'], ['savepoint']])
    await expect(inTransaction(ctx, async (txCtx) => {
      await afterCommit(txCtx, () => void told.push(['rolled back']))
      throw new Error('no')
    })).rejects.toThrow('no')
    expect(told).toHaveLength(2)
  })

  it('puts the isolation level and the access mode into BEGIN', async () => {
    const [row] = await as('backups').transaction(tx => tx.execute<{ level: string, readOnly: string }>(sql`select current_setting('transaction_isolation') as level, current_setting('transaction_read_only') as "readOnly"`), { isolationLevel: 'repeatable read', accessMode: 'read only' }) as { level: string, readOnly: string }[]
    expect(row).toEqual({ level: 'repeatable read', readOnly: 'on' })
    await expect(as('backups').transaction(async (tx) => {
      await nested(tx, async () => undefined, { isolationLevel: 'serializable' })
    })).rejects.toThrow('keeps its isolation level')
  })

  it('runs a read-only request in one read-only transaction that writes nothing, whoever is on it', async () => {
    const request = { db: test.db, actor: null, via: 'test' } as unknown as ServiceContext
    await inReadOnlyTransaction(request, async (ctx) => {
      expect(isReadOnlyTransaction(ctx.db)).toBe(true)
      expect(await owner(ctx.db)).toBe('kernel')
      const reader = forModule(ctx, 'shop')
      expect(isReadOnlyTransaction(reader.db)).toBe(true)
      expect(await owner(reader.db)).toBe('package:shop')
      expect(await failure(reader.db.execute(sql`insert into notes values ('no')`))).toMatch(/read-only transaction/)
    }).catch((error: unknown) => {
      // The failed insert fails the transaction: its commit says so.
      expect(String(error)).toMatch(/rolled back|read-only/)
    })
    await inReadOnlyTransaction(request, async (ctx) => {
      // Too late to turn writes on: the settings' statement ran first.
      await expect(ctx.db.execute(sql`set transaction read write`)).rejects.toThrow()
    }).catch(() => null)
    // A savepoint in it stays read-only; a read-write one is refused.
    await inReadOnlyTransaction(request, async (ctx) => {
      await inTransaction(ctx, async inner => expect(isReadOnlyTransaction(inner.db)).toBe(true))
      await expect(ctx.db.transaction(async () => undefined, { accessMode: 'read write' })).rejects.toThrow('read-only too')
    })
    // A read-only savepoint of a read-write transaction: `SET TRANSACTION READ ONLY` in it, as before.
    await as('content').transaction(async (tx) => {
      await nested(tx, async (inner) => {
        expect(isReadOnlyTransaction(inner)).toBe(true)
        expect(await failure(inner.execute(sql`insert into notes values ('no')`))).toMatch(/read-only transaction/)
        throw new Error('rolled back')
      }, { accessMode: 'read only' }).catch(() => null)
      expect(isReadOnlyTransaction(tx)).toBe(false)
    })
    expect(await notes()).toEqual([])
    expect(await leftOpen()).toBe(0)
  })

  it('fails a read-only transaction whose work caught a failed statement: its commit answers ROLLBACK', async () => {
    await expect(as('content').transaction(async (tx) => {
      expect(await failure(tx.execute(sql`select 1/0`))).toMatch(/division by zero/)
      return 'answered'
    }, { accessMode: 'read only' })).rejects.toThrow('The transaction was rolled back')
    // A failure a savepoint's rollback undid leaves it sound: it commits.
    expect(await as('content').transaction(async (tx) => {
      await nested(tx, async inner => inner.execute(sql`select 1/0`), {}).catch(() => null)
      await tx.execute(sql`select 1`)
      return 'answered'
    }, { accessMode: 'read only' })).toBe('answered')
    expect(await leftOpen()).toBe(0)
  })

  it('keeps a read-only transaction failed through the savepoints that follow a caught failure', async () => {
    const readOnly = { accessMode: 'read only' } as const
    const division = (tx: DbOrTx) => tx.execute(sql`select 1/0`)
    // A savepoint that runs nothing: it is never sent on its own, so nothing rolls back, and the failure stands.
    await expect(as('content').transaction(async (tx) => {
      await failure(division(tx))
      expect(await nested(tx, async () => 'nothing', {})).toBe('nothing')
      return 'answered'
    }, readOnly)).rejects.toThrow(/rolled back|aborted/)
    // A savepoint whose own statement fails as well.
    await expect(as('content').transaction(async (tx) => {
      await failure(division(tx))
      expect(await failure(nested(tx, async inner => division(inner), {}))).toMatch(/aborted/)
      return 'answered'
    }, readOnly)).rejects.toThrow('The transaction was rolled back')
    // An inner savepoint rolled back (which left the transaction sound), then the outer one caught a failure of its own:
    // the inner rollback does not hide the later failure.
    await expect(as('content').transaction(async (tx) => {
      expect(await nested(tx, async (outer) => {
        await nested(outer, async inner => division(inner), {}).catch(() => null)
        await failure(division(outer))
        return 'answered'
      }, {})).toBe('answered')
      return 'answered'
    }, readOnly)).rejects.toThrow(/rolled back|aborted/)
    // A failure caught on another owner's handle on the same transaction fails it as well.
    await expect(as('content').transaction(async (tx) => {
      await failure(division(as('privacy', tx)))
      await failure(as('privacy', tx).execute(sql`select 1`))
      return 'answered'
    }, readOnly)).rejects.toThrow('The transaction was rolled back')
    expect(await leftOpen()).toBe(0)
  })

  it('refuses a tenant other than the one, and an owner that is no module or plugin', () => {
    expect(() => scopedDb(test.db, { owner: 'content', tenant: 'other' })).toThrow('unknown tenant "other"')
    expect(() => scopedDb(test.db, { owner: 'Content; reset role', tenant: MAIN_TENANT })).toThrow('no module\'s or plugin\'s name')
  })

  it('hides the client and refuses statements once its transaction is over', async () => {
    expect(() => (as('content') as { $client: unknown }).$client).toThrow('has no client')
    let kept: DbOrTx | undefined
    await as('content').transaction(async (tx) => {
      kept = tx
      await tx.execute(sql`select 1`)
    })
    expect(await failure(kept!.execute(sql`select 1`))).toBe('This transaction is over: its handle runs nothing more')
  })

  it('leaves no connection inside a transaction when a statement fails, is cancelled or its connection is killed', async () => {
    const scoped = as('content')
    await expect(scoped.execute(sql`select 1 / 0`)).rejects.toThrow()
    expect(await leftOpen()).toBe(0)
    for (const stop of ['pg_cancel_backend', 'pg_terminate_backend']) {
      // drizzle's query runs again each time it is awaited: awaited once, here.
      const running = failure(scoped.execute(sql`select pg_sleep(30)`))
      let stopped = false
      for (let tries = 0; tries < 100 && !stopped; tries++) {
        const rows = await test.owner.execute<{ done: boolean }>(sql`select ${sql.raw(stop)}(pid) as done from pg_stat_activity where datname = current_database() and state = 'active' and query = 'select pg_sleep(30)'`)
        stopped = rows.some(row => row.done)
        if (!stopped) await new Promise(resolve => setTimeout(resolve, 20))
      }
      expect(stopped).toBe(true)
      expect(await running).toMatch(stop === 'pg_cancel_backend' ? /canceling statement/ : /terminating connection/)

      // The pool goes on: the next statements run, outside any transaction, with their own settings.
      expect(await seen(scoped)).toEqual({ owner: 'content', tenant: 'main' })
      const [fresh] = await test.db.execute<{ fresh: boolean }>(sql`select now() = statement_timestamp() as fresh`)
      expect(fresh!.fresh).toBe(true)
      expect(await leftOpen()).toBe(0)
    }
  })

  it('gives a module its accessor: the context\'s handle, on the same transaction, as the module', async () => {
    const content = moduleData('content')
    const ctx = rootContext(test.db, 'test')
    expect(await owner(content.db(ctx))).toBe('content')
    await inTransaction(ctx, async (txCtx) => {
      await content.db(txCtx).execute(sql`insert into notes values ('mine')`)
      expect(await owner(content.db(txCtx))).toBe('content')
      expect(await owner(txCtx.db)).toBe('kernel')
      expect(await txCtx.db.execute(sql`select count(*)::int as n from notes`)).toEqual([{ n: 1 }])
    })
    expect(await notes()).toEqual(['mine'])
  })

  it('runs a callback a module registers as that module, and one a plugin registers as the plugin, whoever calls it', async () => {
    const seen: string[] = []
    const fromContent = moduleData('content').own(async (db: DbOrTx) => void seen.push(String(await owner(db))))
    const fromShop = moduleCallback('shop', async (db: DbOrTx) => void seen.push(String(await owner(db))))
    const privacy = moduleData('privacy')
    const ctx = rootContext(test.db, 'test')
    await fromContent(privacy.db(ctx))
    await fromShop(privacy.db(ctx))
    await inTransaction(ctx, async (txCtx) => {
      await fromContent(privacy.db(txCtx))
      await fromShop(privacy.db(txCtx))
    })
    expect(seen).toEqual(['content', 'package:shop', 'content', 'package:shop'])
  })

  it('runs drizzle\'s relational queries with its owner too, in a transaction and out of one', async () => {
    await test.owner.execute(sql`create view seen_owner as select current_setting('shade.owner', true) as owner`)
    await test.owner.execute(sql`grant select on seen_owner to shade_app`)
    // A view stands in for a table here: the relational query only selects from it.
    const asTable = pgTable('seen_owner', { owner: text('owner') })
    const withSchema = drizzle(test.db.$client, { schema: { seenOwner: asTable } }) as unknown as Database
    const relational = (db: DbOrTx) => (db as unknown as { query: { seenOwner: { findFirst: () => Promise<{ owner: string | null } | undefined> } } }).query.seenOwner.findFirst()
    expect(await relational(withSchema)).toEqual({ owner: null })
    expect(await relational(as('content', withSchema))).toEqual({ owner: 'content' })
    await as('content', withSchema).transaction(async (tx) => {
      expect(await relational(tx)).toEqual({ owner: 'content' })
      expect(await relational(as('package:shop', tx))).toEqual({ owner: 'package:shop' })
    })
  })

  /** Every statement `work` sends through the pool's connections, framing included, in order. */
  const sentBy = async (work: () => Promise<unknown>) => {
    const sent: string[] = []
    const client = test.db.$client as unknown as { options: { debug?: (connection: number, query: string) => void } }
    client.options.debug = (_connection, query) => void sent.push(query.trim())
    try {
      await work()
    } finally {
      client.options.debug = undefined
    }
    return sent
  }
  /** A request's context: no one scoped its handle. */
  const unscoped = () => ({ db: test.db, actor: null, via: 'test' }) as unknown as ServiceContext

  it('opens inTransaction on a context no one scoped itself: BEGIN goes with the first statement\'s settings, sent again only when the owner changes', async () => {
    const content = moduleData('content')
    const sent = await sentBy(() => inTransaction(unscoped(), async (txCtx) => {
      await content.db(txCtx).execute(sql`insert into notes values ('one')`)
      await content.db(txCtx).execute(sql`insert into notes values ('two')`)
      await as('package:shop', txCtx.db).execute(sql`select 1`)
      await inTransaction(txCtx, async inner => content.db(inner).execute(sql`select 2`))
    }))
    expect(sent).toEqual([
      'begin; select set_config(\'shade.owner\', \'content\', true), set_config(\'shade.tenant\', \'main\', true)',
      'insert into notes values (\'one\')',
      'insert into notes values (\'two\')',
      expect.stringMatching(/^select set_config\('shade\.owner'/),
      'select 1',
      'savepoint shade_1',
      expect.stringMatching(/^select set_config\('shade\.owner'/),
      'select 2',
      'release savepoint shade_1',
      'commit'
    ])
    expect(await notes()).toEqual(['one', 'two'])
  })

  it('runs no statement in inTransaction with an owner it was not given: the unscoped context\'s own handle names none, whoever ran before', async () => {
    const check = scopeCheckSql(['content'])
    await test.owner.execute(sql.raw(`create table owned (text text not null); alter table owned enable row level security; create policy owned on owned using (${check}) with check (${check}); grant select, insert on owned to shade_app`))
    const content = moduleData('content')
    await content.db({ db: test.db }).execute(sql`insert into owned values ('mine')`)
    const rows = async (db: DbOrTx) => (await db.execute<{ n: number }>(sql`select count(*)::int as n from owned`))[0]!.n
    await inTransaction(unscoped(), async (txCtx) => {
      expect(await rows(txCtx.db)).toBe(0)
      expect(await rows(content.db(txCtx))).toBe(1)
      // The content module's settings are still in the transaction: the unscoped handle clears them for its statement.
      expect(await owner(txCtx.db)).toBeFalsy()
      expect(await rows(txCtx.db)).toBe(0)
      expect(await rows(as('package:shop', txCtx.db))).toBe(0)
      expect(await rows(content.db(txCtx))).toBe(1)
      expect(scopeOf(txCtx.db)).toBeUndefined()
    })
  })

  it('fails the transaction, and writes nothing, when its settings fail', async () => {
    await test.owner.execute(sql`revoke execute on function pg_catalog.set_config(text, text, boolean) from public`)
    const content = moduleData('content')
    // The first statement's (sent with BEGIN), on the pool, and a later owner's in a transaction.
    expect(await failure(inTransaction(unscoped(), async txCtx => content.db(txCtx).execute(sql`insert into notes values ('gone')`)))).toMatch(/permission denied/)
    expect(await failure(content.db({ db: test.db }).execute(sql`insert into notes values ('gone')`))).toMatch(/permission denied/)
    expect(await failure(inTransaction(unscoped(), async (txCtx) => {
      await txCtx.db.execute(sql`insert into notes values ('gone')`)
      await content.db(txCtx).execute(sql`insert into notes values ('gone too')`)
    }))).toMatch(/permission denied/)
    expect(await notes()).toEqual([])
    expect(await leftOpen()).toBe(0)
  })
})
