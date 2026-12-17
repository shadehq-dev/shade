import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { conflict } from '../../../../kernel/errors.ts'
import type { PersonalDataSubject, ProgramHost } from '../../../../kernel/ports.ts'
import { programHostPort } from '../../../../kernel/service-ports.ts'
import { recordError } from '../../../../modules/errors/errors/server/index.ts'
import { registerAccountData, registerPersonalData } from '../../../../features/privacy/server/index.ts'
import { defineQueue, enqueue } from '../../../../kernel/queue/queue.ts'
import { hostRefusal } from './host.ts'
import { programs } from './programs.sql.ts'
import { db, own } from './data.ts'

/*
 * What the client's programs keep about people (decisions 0017 and 0006 point 2.8; programs host plan step H5). A
 * program that declares `personalData` answers find and erase through the host (its fixed paths, shade-programs'
 * README), so an admin's lookup, export and erase and a user's own download reach it like any other source:
 * - `kept: 'person'`: by the person's email address;
 * - `kept: 'account'`: by the ids of the person's accounts, read before anything is erased.
 * Only approved programs with personal data are asked. One that cannot answer (no host, not running, failing) fails the
 * lookup or the erase with its reason, rather than leaving its data out unseen. An erase asks the programs first,
 * outside any transaction (`outsideDatabase`), before SHADE deletes anything of its own: one that fails stops it there,
 * and asking again erases the rest (a program erases nothing the second time). Deleting a user account, by an admin
 * or by the user, erases what `kept: 'account'` programs keep for it through a job in the same transaction
 * (`programAccountErasures`), so it happens once the host can be reached.
 */

/** The approved programs that keep personal data, by name, and how they keep it. */
async function keepingPrograms(db: DbOrTx, kept?: 'account' | 'person'): Promise<{ name: string, kept: 'account' | 'person' }[]> {
  const rows = await db.select({ name: programs.name, declaration: programs.declaration }).from(programs).where(eq(programs.status, 'approved')).orderBy(programs.name)
  return rows.flatMap(({ name, declaration }) => {
    const how = declaration.capabilities.personalData?.kept
    return how && (!kept || how === kept) ? [{ name, kept: how }] : []
  })
}

/** How a program knows the person, or null when it can know nothing of them (no accounts, for one keeping by account). */
function subjectFor(kept: 'account' | 'person', email: string, accountIds: readonly string[]): PersonalDataSubject | null {
  if (kept === 'person') return { email }
  return accountIds.length ? { accountIds: [...accountIds] } : null
}

/** The host, or CONFLICT naming the program whose personal data no host can reach. */
function hostFor(ctx: ServiceContext, name: string): ProgramHost {
  const host = programHostPort(ctx)
  if (!host) throw conflict({ key: 'programs.errors.personalDataNoHost', params: { name } }, `The program ${name} keeps personal data, and no host is set up to reach it: set SHADE_PROGRAMS_URL and SHADE_PROGRAMS_TOKEN`)
  return host
}

registerPersonalData({
  key: 'programs',
  label: 'privacy.kinds.programs',
  // Erased first, outside any transaction (privacy.ts): a program that fails stops the erase before SHADE deletes anything.
  outsideDatabase: true,
  find: async (ctx, email, accountIds) => {
    const found: { program: string, records: unknown[] }[] = []
    for (const { name, kept } of await keepingPrograms(db(ctx))) {
      const subject = subjectFor(kept, email, accountIds)
      if (!subject) continue
      const host = hostFor(ctx, name)
      try {
        const { records } = await host.personalData(name, 'find', subject)
        if (records.length) found.push({ program: name, records })
      } catch (error) {
        throw hostRefusal(error, name)
      }
    }
    return found
  },
  erase: async (ctx, email, accountIds) => {
    let deleted = 0
    for (const { name, kept } of await keepingPrograms(db(ctx))) {
      const subject = subjectFor(kept, email, accountIds)
      if (!subject) continue
      const host = hostFor(ctx, name)
      try {
        deleted += (await host.personalData(name, 'erase', subject)).deleted
      } catch (error) {
        throw hostRefusal(error, name)
      }
    }
    return deleted
  }
})

/** How long after a job ran out of tries the erasure is planned again: it is owed (decision 0017), so it is never dropped. */
const ERASE_AGAIN_AFTER_MS = 86_400_000

/**
 * Erasing what `kept: 'account'` programs keep for deleted accounts: one job per deletion, on the worker, tried
 * again with backoff while the host or a program cannot be reached; past its tries it is in the error log, and planned
 * again a day later, for as long as it takes. A job run twice erases nothing the second time.
 */
export const programAccountErasures = defineQueue<{ accountIds: string[] }>({
  name: 'programs.erase-accounts',
  concurrency: 1,
  retries: 8,
  backoffMs: 60_000,
  timeoutMs: 55_000,
  handle: async (ctx, { accountIds }) => {
    for (const { name } of await keepingPrograms(db(ctx), 'account')) {
      try {
        await hostFor(ctx, name).personalData(name, 'erase', { accountIds })
      } catch (error) {
        throw hostRefusal(error, name)
      }
    }
  },
  giveUp: async (ctx, data, error) => {
    await recordError(ctx, { source: 'job', scope: 'programs.erase-accounts', error }).catch(() => null)
    await enqueue(db(ctx), programAccountErasures, data, { runAt: new Date(Date.now() + ERASE_AGAIN_AFTER_MS) })
  }
})

// Found and erased by address above (with the accounts' ids); here only so deleting an account reaches the programs too.
registerAccountData({
  key: 'programs-accounts',
  label: 'privacy.kinds.programs',
  find: async () => [],
  erase: own(async (db, accountIds) => {
    if ((await keepingPrograms(db, 'account')).length) await enqueue(db, programAccountErasures, { accountIds: [...accountIds] })
    return 0
  })
})
