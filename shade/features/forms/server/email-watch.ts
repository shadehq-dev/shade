import { systemActor } from '../../../kernel/actor.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { noopHooks } from '../../../kernel/hooks.ts'
import { log } from '../../../kernel/log.ts'
import { trace } from '../../../kernel/trace.ts'
import { registerAddressWatcher } from '../../email/server/index.ts'
import { uncheckedEntries } from '../../entries/server/index.ts'
import type { FormData } from '../shared/forms.ts'

/*
 * The business's own inboxes (decision 0010 point 29.3): a form's notification addresses. When one of them is blocked, the
 * `email-suppressed` alert names the form, so the business hears that its submissions are not reaching it (they are
 * still on the Forms screen). Forms are few: they are read whole, by pages.
 */

/** A reading context on `db`, as the system: only the entries' own reads are made with it. */
const reader = (db: DbOrTx): ServiceContext => ({ db, log, trace, actor: systemActor('forms'), via: 'cli', hooks: noopHooks, get files(): never {
  throw new Error('Not used to read forms')
}, get rebuild(): never {
  throw new Error('Not used to read forms')
} }) as ServiceContext

registerAddressWatcher('forms', async (db, addresses) => {
  const wanted = new Set(addresses)
  const found: { address: string, label: string }[] = []
  for (let page = 1; ; page++) {
    const forms = await uncheckedEntries.list(reader(db), 'forms', { page, perPage: 100, status: 'any' })
    for (const form of forms.items) {
      const data = form.data as Partial<FormData>
      for (const address of (data.notify ?? '').split(/[\s,;]+/).map(entry => entry.trim().toLowerCase())) {
        if (wanted.has(address)) found.push({ address, label: `the form ${data.title ?? form.id}` })
      }
    }
    if (page * 100 >= forms.total) return found
  }
})
