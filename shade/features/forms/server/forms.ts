import { and, count, desc, eq } from 'drizzle-orm'
import * as z from 'zod'
import type { Paginated } from '../../../platform/common'
import type { ServiceContext } from '../../../platform/context'
import { tables } from '../../../platform/db'
import { notFound, parseInput, validation } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { normalizeUuid, pageOf, toIso } from '../../../platform/service-helpers'
import { recordAudit } from '../../audit/server/audit'
import { sendEmail } from '../../email/server/email'
import { uncheckedEntries } from '../../entries/server/collections'
import { readSiteSettings } from '../../settings/server/settings'
import { FormSubmissionQuery, FormSubmitInput, toPublicForm, type FormData, type FormSubmission, type PublicForm, type PublicFormField } from '../shared/forms'

/*
 * The form builder (decision 0012). Editors build forms in the `forms` collection; visitors send them through
 * `submitForm` (public); editors read the submissions. Only published forms take submissions, and only their
 * fields: anything else a visitor sends is ignored.
 */

/** Submissions faster than this after the form loaded are bots. */
const MIN_FILL_MS = 3000

/** The published version of a form, or NOT_FOUND. */
async function publishedForm(ctx: ServiceContext, id: string): Promise<{ form: PublicForm, notify: string[] }> {
  const key = normalizeUuid(id)
  const entry = key ? await uncheckedEntries.get(ctx, 'forms', key).catch(() => null) : null
  if (!entry?.meta.publishedVersionId) throw notFound('Form not found')
  const version = await uncheckedEntries.getVersion(ctx, 'forms', entry.id, entry.meta.publishedVersionId)
  const data = version.data as FormData
  const address = z.email().max(254)
  const notify = (data.notify ?? '').split(/[\s,;]+/).filter(entry => address.safeParse(entry).success)
  return { form: toPublicForm(entry.id, data), notify }
}

/** The value of one field, checked against its type; `null` when it is empty. VALIDATION issues are collected. */
function checkValue(field: PublicFormField, raw: unknown, issues: { path: string, message: string }[]): string | null {
  const path = `values.${field.id}`
  if (field.type === 'checkbox') {
    if (field.required && raw !== true) issues.push({ path, message: 'Required' })
    return raw === true ? 'yes' : null
  }
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value) {
    if (field.required) issues.push({ path, message: 'Required' })
    return null
  }
  const ok = {
    text: value.length <= 500,
    textarea: value.length <= 10_000,
    email: z.email().max(254).safeParse(value).success,
    phone: /^[+\d][\d\s()./-]{4,29}$/.test(value),
    number: value.length <= 30 && Number.isFinite(Number(value.replace(',', '.'))),
    date: z.iso.date().safeParse(value).success,
    select: field.options.includes(value)
  }[field.type]
  if (!ok) issues.push({ path, message: `Not a valid ${field.type}` })
  return value
}

/**
 * A visitor sends a form. **Public**: no permission check; these are the protection:
 * - only published forms, and only their fields (other keys are ignored), each checked against its type;
 * - honeypot or filled in under 3 seconds → pretend success, store nothing; the route's rate limit per IP;
 * - only a keyed hash of the IP is kept.
 * The submission is emailed to the form's addresses after it is stored (reply-to: the first email field); a
 * failure is logged, never shown to the visitor.
 */
export async function submitForm(ctx: ServiceContext, id: string, input: z.input<typeof FormSubmitInput>, meta: { ip: string | null }): Promise<{ ok: true }> {
  const parsed = parseInput(FormSubmitInput, input)
  const { form, notify } = await publishedForm(ctx, id)
  if (parsed.website || (parsed.elapsedMs !== undefined && parsed.elapsedMs < MIN_FILL_MS)) return { ok: true }

  const issues: { path: string, message: string }[] = []
  const answers = form.fields.map(field => ({ id: field.id, label: field.label, value: checkValue(field, parsed.values[field.id], issues) ?? '' }))
  if (issues.length) throw validation('Invalid input', issues)

  const row = await ctx.db.transaction(async (tx) => {
    const [inserted] = await tx.insert(tables.formSubmissions).values({
      formId: form.id,
      answers,
      pageId: parsed.pageId ?? null,
      ipHash: meta.ip && ctx.vault ? ctx.vault.hash(meta.ip) : null
    }).returning()
    await recordAudit(tx, ctx, { action: 'forms.submit', targetType: 'form', targetId: form.id, summary: `Received a submission of "${form.title}"` })
    return inserted!
  })

  if (notify.length) {
    try {
      const site = await readSiteSettings(ctx.db)
      const replyTo = form.fields.find(field => field.type === 'email' && answers.find(answer => answer.id === field.id)?.value)
      const oneLine = (text: string) => text.replace(/[\r\n]+/g, ' ').trim()
      await sendEmail(ctx, {
        to: notify,
        subject: oneLine(`${form.title} via ${site.siteName}`).slice(0, 200),
        text: [
          `A new submission of "${form.title}":`,
          '',
          ...answers.flatMap(answer => [`${answer.label}:`, answer.value || '—', '']),
          '—',
          'It is also under Form submissions in your SHADE admin.'
        ].join('\n'),
        ...(replyTo ? { replyTo: oneLine(answers.find(answer => answer.id === replyTo.id)!.value) } : {})
      }, 'forms')
    } catch (error) {
      console.error(`[forms] the submission of ${row.id} could not be emailed`, error)
    }
  }
  return { ok: true }
}

const toSubmission = (row: typeof tables.formSubmissions.$inferSelect): FormSubmission => ({
  id: row.id,
  formId: row.formId,
  answers: row.answers,
  pageId: row.pageId,
  createdAt: toIso(row.createdAt)
})

/** A form's submissions, newest first. Permission `collections.forms.read`. */
export async function listFormSubmissions(ctx: ServiceContext, formId: string, query: z.input<typeof FormSubmissionQuery>): Promise<Paginated<FormSubmission>> {
  assertCan(ctx.actor, 'collections.forms.read')
  const parsed = parseInput(FormSubmissionQuery, query)
  const key = normalizeUuid(formId)
  if (!key) throw notFound('Form not found')
  const { limit, offset } = pageOf(parsed)
  const where = eq(tables.formSubmissions.formId, key)
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(tables.formSubmissions).where(where).orderBy(desc(tables.formSubmissions.createdAt), desc(tables.formSubmissions.id)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(tables.formSubmissions).where(where)
  ])
  return { items: rows.map(toSubmission), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/** Every submission of a form as CSV (UTF-8 with BOM for spreadsheets), oldest first. Permission `collections.forms.read`. */
export async function exportFormSubmissions(ctx: ServiceContext, formId: string): Promise<string> {
  assertCan(ctx.actor, 'collections.forms.read')
  const key = normalizeUuid(formId)
  if (!key) throw notFound('Form not found')
  const rows = await ctx.db.select().from(tables.formSubmissions).where(eq(tables.formSubmissions.formId, key)).orderBy(tables.formSubmissions.createdAt)
  // Columns: every label that ever appeared, in order (fields are matched by label, so reordering keeps columns).
  const columns = new Set<string>()
  for (const row of rows) for (const answer of row.answers) columns.add(answer.label)
  // Values starting with = + - @ would be formulas in a spreadsheet: prefix them.
  const cell = (value: string) => {
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
    return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  const lines = [
    ['Sent', ...columns].map(cell).join(','),
    ...rows.map(row => [toIso(row.createdAt), ...[...columns].map(label => row.answers.find(answer => answer.label === label)?.value ?? '')].map(cell).join(','))
  ]
  return `\uFEFF${lines.join('\r\n')}\r\n`
}

/** Deletes one submission (a visitor's request). Permission `collections.forms.delete`. NOT_FOUND. */
export async function deleteFormSubmission(ctx: ServiceContext, formId: string, id: string): Promise<void> {
  assertCan(ctx.actor, 'collections.forms.delete')
  const form = normalizeUuid(formId)
  const key = normalizeUuid(id)
  await ctx.db.transaction(async (tx) => {
    const [deleted] = form && key ? await tx.delete(tables.formSubmissions).where(and(eq(tables.formSubmissions.id, key), eq(tables.formSubmissions.formId, form))).returning() : []
    if (!deleted) throw notFound('Submission not found')
    await recordAudit(tx, ctx, { action: 'collections.forms.delete', targetType: 'form-submission', targetId: deleted.id, summary: 'Deleted a form submission' })
  })
}
