import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { conflict } from '../../../kernel/errors.ts'
import type { PersonalDataSubject, ServiceHost } from '../../../kernel/ports.ts'
import { recordError } from '../../errors/server/index.ts'
import { registerAccountData, registerPersonalData } from '../../privacy/server/index.ts'
import { defineQueue, enqueue } from '../../queue/server/index.ts'
import { hostRefusal } from './host.ts'
import { services } from './services.sql.ts'

/*
 * What the client's services keep about people (decisions 0018 and 0002 point 14.8; shade-services plan step H5). A
 * service that declares `personalData` answers find and erase through the host (its fixed paths, shade-services'
 * README), so an admin's lookup, export and erase and a user's own download reach it like any other source:
 * - `kept: 'person'`: by the person's email address;
 * - `kept: 'user'`: by the ids of the person's user accounts, read before anything is erased.
 * Only approved services with personal data are asked. One that cannot answer (no host, not running, failing) fails the
 * lookup or the erase with its reason, rather than leaving its data out unseen. An erase asks the services first,
 * outside any transaction (`outsideDatabase`), before SHADE deletes anything of its own: one that fails stops it there,
 * and asking again erases the rest (a service erases nothing the second time). Deleting a user account, by an admin
 * or by the user, erases what `kept: 'user'` services keep for it through a job in the same transaction
 * (`serviceAccountErasures`), so it happens once the host can be reached.
 */

/** The approved services that keep personal data, by name, and how they keep it. */
async function keepingServices(db: DbOrTx, kept?: 'user' | 'person'): Promise<{ name: string, kept: 'user' | 'person' }[]> {
  const rows = await db.select({ name: services.name, declaration: services.declaration }).from(services).where(eq(services.status, 'approved')).orderBy(services.name)
  return rows.flatMap(({ name, declaration }) => {
    const how = declaration.capabilities.personalData?.kept
    return how && (!kept || how === kept) ? [{ name, kept: how }] : []
  })
}

/** How a service knows the person, or null when it can know nothing of them (no accounts, for one keeping by account). */
function subjectFor(kept: 'user' | 'person', email: string, accountIds: readonly string[]): PersonalDataSubject | null {
  if (kept === 'person') return { email }
  return accountIds.length ? { userIds: [...accountIds] } : null
}

/** The host, or CONFLICT naming the service whose personal data no host can reach. */
function hostFor(ctx: ServiceContext, name: string): ServiceHost {
  if (!ctx.serviceHost) throw conflict({ key: 'services.errors.personalDataNoHost', params: { name } }, `The service ${name} keeps personal data, and no host is set up to reach it: set SHADE_SERVICES_URL and SHADE_SERVICES_TOKEN`)
  return ctx.serviceHost
}

registerPersonalData({
  key: 'services',
  label: 'privacy.kinds.services',
  // Erased first, outside any transaction (privacy.ts): a service that fails stops the erase before SHADE deletes anything.
  outsideDatabase: true,
  find: async (ctx, email, accountIds) => {
    const found: { service: string, records: unknown[] }[] = []
    for (const { name, kept } of await keepingServices(ctx.db)) {
      const subject = subjectFor(kept, email, accountIds)
      if (!subject) continue
      const host = hostFor(ctx, name)
      try {
        const { records } = await host.personalData(name, 'find', subject)
        if (records.length) found.push({ service: name, records })
      } catch (error) {
        throw hostRefusal(error, name)
      }
    }
    return found
  },
  erase: async (ctx, email, accountIds) => {
    let deleted = 0
    for (const { name, kept } of await keepingServices(ctx.db)) {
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

/**
 * Erasing what `kept: 'user'` services keep for deleted user accounts: one job per deletion, on the worker, tried
 * again with backoff while the host or a service cannot be reached; past its tries it is in the error log. A job run
 * twice erases nothing the second time.
 */
export const serviceAccountErasures = defineQueue<{ userIds: string[] }>({
  name: 'services.erase-accounts',
  concurrency: 1,
  retries: 8,
  backoffMs: 60_000,
  timeoutMs: 55_000,
  handle: async (ctx, { userIds }) => {
    for (const { name } of await keepingServices(ctx.db, 'user')) {
      try {
        await hostFor(ctx, name).personalData(name, 'erase', { userIds })
      } catch (error) {
        throw hostRefusal(error, name)
      }
    }
  },
  giveUp: async (ctx, _data, error) => {
    await recordError(ctx, { source: 'job', scope: 'services.erase-accounts', error }).catch(() => null)
  }
})

// Found and erased by address above (with the accounts' ids); here only so deleting an account reaches the services too.
registerAccountData({
  key: 'services-accounts',
  label: 'privacy.kinds.services',
  find: async () => [],
  erase: async (db, accountIds) => {
    if ((await keepingServices(db, 'user')).length) await enqueue(db, serviceAccountErasures, { userIds: [...accountIds] })
    return 0
  }
})
