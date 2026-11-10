import { lt, sql } from 'drizzle-orm'
import { toIso } from '../../../kernel/service-helpers.ts'
import { registerPersonalData } from '../../privacy/server/index.ts'
import { registerRetention } from '../../retention/server/index.ts'
import { formSubmissions } from './forms.sql.ts'

/*
 * What forms keep about people, and for how long (decision 0018): the submissions. Registered by forms itself
 * (cleanup step 5), so privacy and retention never read its table.
 */

/** Form answers that are this address, so the submission is theirs. */
const submittedBy = (email: string) => sql`exists (select 1 from jsonb_array_elements(${formSubmissions.answers}) as answer where lower(answer->>'value') = ${email})`

registerPersonalData({
  key: 'form-submissions',
  label: 'privacy.kinds.formSubmissions',
  find: async (ctx, email) => (await ctx.db.select({ formId: formSubmissions.formId, answers: formSubmissions.answers, consent: formSubmissions.consent, createdAt: formSubmissions.createdAt })
    .from(formSubmissions).where(submittedBy(email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) })),
  erase: async (ctx, email) => (await ctx.db.delete(formSubmissions).where(submittedBy(email)).returning({ id: formSubmissions.id })).length
})

registerRetention({
  key: 'form-submissions',
  label: 'retention.kinds.formSubmissions',
  defaultDays: 365,
  minDays: 30,
  purge: async (db, before) => (await db.delete(formSubmissions).where(lt(formSubmissions.createdAt, before)).returning({ id: formSubmissions.id })).length
})
