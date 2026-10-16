import { lt, sql } from 'drizzle-orm'
import { tables } from '../../../platform/db'
import { toIso } from '../../../platform/service-helpers'
import { registerPersonalData } from '../../privacy/server'
import { registerRetention } from '../../retention/server'

/*
 * What forms keep about people, and for how long (decisions 0019, 0026): the submissions. Registered by forms itself
 * (cleanup step 5), so privacy and retention never read its table.
 */

/** Form answers that are this address, so the submission is theirs. */
const submittedBy = (email: string) => sql`exists (select 1 from jsonb_array_elements(${tables.formSubmissions.answers}) as answer where lower(answer->>'value') = ${email})`

registerPersonalData({
  key: 'form-submissions',
  label: 'privacy.kinds.formSubmissions',
  find: async (ctx, email) => (await ctx.db.select({ formId: tables.formSubmissions.formId, answers: tables.formSubmissions.answers, consent: tables.formSubmissions.consent, createdAt: tables.formSubmissions.createdAt })
    .from(tables.formSubmissions).where(submittedBy(email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) })),
  erase: async (ctx, email) => (await ctx.db.delete(tables.formSubmissions).where(submittedBy(email)).returning({ id: tables.formSubmissions.id })).length
})

registerRetention({
  key: 'form-submissions',
  label: 'retention.kinds.formSubmissions',
  defaultDays: 365,
  minDays: 30,
  purge: async (db, before) => (await db.delete(tables.formSubmissions).where(lt(tables.formSubmissions.createdAt, before)).returning({ id: tables.formSubmissions.id })).length
})
