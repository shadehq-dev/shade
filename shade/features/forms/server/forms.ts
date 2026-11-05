import { and, count, desc, eq, inArray, sql } from 'drizzle-orm'
import type { FormInfo } from '@shadestack/tree'
import type { DbOrTx } from '../../../kernel/db'
import * as z from 'zod'
import type { Paginated, ValidationIssue } from '../../../kernel/common'
import { systemContext, type ServiceContext } from '../../../kernel/context'
import { INVALID_INPUT, notFound, parseInput, validation } from '../../../kernel/errors'
import { assertCan } from '../../../kernel/permissions'
import { normalizeUuid, pageOf, toIso } from '../../../kernel/service-helpers'
import { recordAudit } from '../../audit/server'
import { sendEmailInLanguages } from '../../email/server'
import { uncheckedEntries, applyTranslation, forms as formsTable, setTreeForms } from '../../entries/server'
import { addressTitles, hasPublicAddress, languagesOf } from '../../paths/server'
import { getCollection } from '../../entries/shared'
import { readSiteSettings } from '../../settings/server'
import { FormSubmissionQuery, FormSubmitInput, MarkSubmissionInput, toPublicForm, type FormData, type FormFieldType, type FormSubmission, type PublishedForm, type PublishedFormField, type SubmissionForm } from '../shared/forms'
// What this part keeps about people, and for how long (privacy and retention, cleanup step 5).
import './kept-data'
import { announceJobs } from '../../queue/server'
import { deliveriesOf, queueDeliveries } from './deliveries'
import { formSubmissions } from './forms.sql'

/*
 * The form builder (decision 0010). Editors build forms in the `forms` collection; visitors send them through
 * `submitForm` (public); editors read the submissions. Only published forms take submissions, and only their
 * fields: anything else a visitor sends is ignored.
 */

/** Submissions faster than this after the form loaded are bots. */
const MIN_FILL_MS = 3000

/**
 * The published version of a form, or NOT_FOUND: in the default language (`form`, what is stored and emailed), and
 * in each other language it has a translation for (`translated`, what visitors on those pages see).
 */
async function publishedForm(ctx: ServiceContext, id: string): Promise<{ form: PublishedForm, translated: PublishedForm[], notify: string[] }> {
  const key = normalizeUuid(id)
  const entry = key ? await uncheckedEntries.get(ctx, 'forms', key).catch(() => null) : null
  if (!entry?.meta.publishedVersionId) throw notFound({ key: 'forms.errors.notFound' }, 'Form not found')
  const version = await uncheckedEntries.getVersion(ctx, 'forms', entry.id, entry.meta.publishedVersionId)
  const data = version.data as FormData
  const fields = getCollection('forms')?.fields ?? []
  const translated = Object.values(version.translations).map(translation => toPublicForm(entry.id, applyTranslation(fields, version.data, translation).data as FormData))
  const address = z.email().max(254)
  const notify = (data.notify ?? '').split(/[\s,;]+/).filter(entry => address.safeParse(entry).success)
  return { form: toPublicForm(entry.id, data), translated, notify }
}

/**
 * A published form in each language it has (editor plan C5c: the Form starter is built from it): the default
 * language's, and each translation's by its language code. Permission `collections.forms.read`. NOT_FOUND for a form
 * that isn't published.
 */
export async function readPublishedForm(ctx: ServiceContext, id: string): Promise<{ form: PublishedForm, translations: Record<string, PublishedForm> }> {
  assertCan(ctx.actor, 'collections.forms.read')
  const key = normalizeUuid(id)
  const [row] = key ? await ctx.db.select({ id: formsTable.id, versionId: formsTable.publishedVersionId }).from(formsTable).where(eq(formsTable.id, key)) : []
  if (!row?.versionId) throw notFound({ key: 'forms.errors.notFound' }, 'Form not found')
  const version = await uncheckedEntries.readVersion(ctx.db, 'forms', row.id, row.versionId)
  const fields = getCollection('forms')?.fields ?? []
  const translations = Object.fromEntries(Object.entries(version.translations).map(([code, translation]) => [code, toPublicForm(row.id, applyTranslation(fields, version.data, translation).data as FormData)]))
  return { form: toPublicForm(row.id, version.data as FormData), translations }
}

/** The published forms, by title: what a Form starter can be built from. Permission `collections.forms.read`. */
export async function listPublishedForms(ctx: ServiceContext): Promise<{ id: string, title: string }[]> {
  assertCan(ctx.actor, 'collections.forms.read')
  const rows = await ctx.db.select({ id: formsTable.id, title: formsTable.title, versionId: formsTable.publishedVersionId }).from(formsTable)
  return rows.filter(row => row.versionId).map(row => ({ id: row.id, title: row.title ?? '' })).sort((a, b) => a.title.localeCompare(b.title))
}

/** The most forms one tree's `sendForm` actions are checked against; more is refused as unknown. */
const MAX_TREE_FORMS = 32

/**
 * What the published forms the `sendForm` actions anywhere in `value` (entry data, a tree) name take, for
 * `validateTree`'s `forms` (editor plan C5c): their fields by name and whether they ask for consent. Read with `db`
 * alone: the check holds for whoever saves. An id that isn't a published form gives undefined.
 */
export async function treeFormLookup(db: DbOrTx, value: unknown): Promise<(id: string) => FormInfo | undefined> {
  const ids = new Set<string>()
  const stack: unknown[] = [value]
  while (stack.length && ids.size < MAX_TREE_FORMS) {
    const next = stack.pop()
    if (!next || typeof next !== 'object') continue
    if (Array.isArray(next)) {
      stack.push(...next)
      continue
    }
    const node = next as Record<string, unknown>
    const key = node.action === 'sendForm' && typeof node.to === 'string' ? normalizeUuid(node.to) : null
    if (key) ids.add(key)
    stack.push(...Object.values(node))
  }
  if (!ids.size) return () => undefined
  const rows = await db.select({ id: formsTable.id, versionId: formsTable.publishedVersionId }).from(formsTable).where(inArray(formsTable.id, [...ids]))
  const found = new Map<string, FormInfo>()
  for (const row of rows) {
    if (!row.versionId) continue
    const form = toPublicForm(row.id, (await uncheckedEntries.readVersion(db, 'forms', row.id, row.versionId)).data as FormData)
    found.set(row.id, { fields: form.fields.map(field => ({ name: field.id, required: field.required })), consent: form.consent !== null })
  }
  return (id) => {
    const key = normalizeUuid(id)
    return key ? found.get(key) : undefined
  }
}

setTreeForms(treeFormLookup)

/**
 * A choice as the default language has it. Visitors on a page in another language pick from that language's
 * choices: a choice found there is mapped to the default choice at the same position (kept as sent when the
 * translation has more choices than the default). Null when the choice is in no language.
 */
function defaultChoice(field: PublishedFormField, value: string, translated: PublishedFormField[]): string | null {
  if (field.options.includes(value)) return value
  for (const other of translated) {
    const position = other.options.indexOf(value)
    if (position >= 0) return field.options[position] ?? value
  }
  return null
}

/** The message for a value its field's kind refuses (a choice's options are checked separately). */
const INVALID_VALUE: Record<FormFieldType, { message: string, key: string }> = {
  text: { message: 'Too long', key: 'forms.errors.tooLong' },
  textarea: { message: 'Too long', key: 'forms.errors.tooLong' },
  email: { message: 'Not a valid email address', key: 'forms.errors.invalidEmail' },
  phone: { message: 'Not a valid phone number', key: 'forms.errors.invalidPhone' },
  number: { message: 'Not a valid number', key: 'forms.errors.invalidNumber' },
  date: { message: 'Not a valid date', key: 'forms.errors.invalidDate' },
  checkbox: { message: 'Not a valid choice', key: 'forms.errors.invalidChoice' },
  select: { message: 'Not a valid choice', key: 'forms.errors.invalidChoice' },
  radio: { message: 'Not a valid choice', key: 'forms.errors.invalidChoice' }
}

/**
 * The value of one field, checked against its type; `null` when it is empty. VALIDATION issues are collected.
 * `translated`: the same field in the form's other languages, whose choices are accepted too.
 */
function checkValue(field: PublishedFormField, raw: unknown, issues: ValidationIssue[], translated: PublishedFormField[] = []): string | null {
  const path = `values.${field.id}`
  if (field.type === 'checkbox') {
    if (field.required && raw !== true) issues.push({ path, message: 'Required', key: 'common.errors.required' })
    return raw === true ? 'yes' : null
  }
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value) {
    if (field.required) issues.push({ path, message: 'Required', key: 'common.errors.required' })
    return null
  }
  const ok = {
    text: value.length <= 500,
    textarea: value.length <= 10_000,
    email: z.email().max(254).safeParse(value).success,
    phone: /^[+\d][\d\s()./-]{4,29}$/.test(value),
    number: value.length <= 30 && Number.isFinite(Number(value.replace(',', '.'))),
    date: z.iso.date().safeParse(value).success,
    select: true,
    radio: true
  }[field.type]
  if (!ok) issues.push({ path, ...INVALID_VALUE[field.type] })
  if (field.type === 'select' || field.type === 'radio') {
    const choice = defaultChoice(field, value, translated)
    if (choice === null) issues.push({ path, message: 'Not a valid choice', key: 'forms.errors.invalidChoice' })
    return choice ?? value
  }
  return value
}

/**
 * A visitor sends a form. **Public**: no permission check; these are the protection:
 * - only published forms, and only their fields (other keys are ignored), each checked against its type;
 * - honeypot or filled in under 3 seconds → pretend success, store nothing; the route's rate limit per IP;
 * - a form with a consent checkbox refuses a submission without it (VALIDATION on `consent`);
 * - only a keyed hash of the IP is kept.
 * Once it is stored and committed, each plugin connected to the form receives it in the background, as the plugin
 * itself (decision 0010, `deliveries.ts`): the answer never waits for a plugin, and one that fails or takes longer
 * than its timeout is recorded as a failed delivery and in the error log; the submission is kept. It is emailed to
 * the form's addresses (reply-to: the first email field); a failure is logged, never shown to the visitor.
 */
export async function submitForm(ctx: ServiceContext, id: string, input: z.input<typeof FormSubmitInput>, meta: { ip: string | null }): Promise<{ ok: true }> {
  const parsed = parseInput(FormSubmitInput, input)
  const { form, translated, notify } = await publishedForm(ctx, id)
  // A bot fills the hidden field, is too fast, or leaves out the time the form was open (the site always sends it).
  if (parsed.website || parsed.elapsedMs === undefined || parsed.elapsedMs < MIN_FILL_MS) return { ok: true }

  const issues: ValidationIssue[] = []
  // A form with a consent checkbox needs it ticked (decision 9): the text sent must be the form's, in one of its
  // languages, and that text is what is kept.
  const consentTexts = [form.consent, ...translated.map(other => other.consent)].filter((text): text is string => !!text)
  const consent = form.consent ? consentTexts.find(text => text === parsed.consent?.trim()) ?? null : null
  if (form.consent && !consent) issues.push({ path: 'consent', message: 'Required', key: 'common.errors.required' })
  const answers = form.fields.map((field) => {
    const others = translated.flatMap(other => other.fields.filter(candidate => candidate.id === field.id))
    return { id: field.id, label: field.label, value: checkValue(field, parsed.values[field.id], issues, others) ?? '' }
  })
  if (issues.length) throw validation(INVALID_INPUT, 'Invalid input', issues)

  // The page it came from counts only when it has an address on the site (the id comes from the visitor).
  const page = parsed.pageId && await hasPublicAddress(ctx.db, parsed.pageId) ? { id: parsed.pageId.toLowerCase() } : undefined
  let committedJobs = false
  const row = await ctx.db.transaction(async (tx) => {
    const [inserted] = await tx.insert(formSubmissions).values({
      formId: form.id,
      answers,
      pageId: page?.id ?? null,
      ipHash: meta.ip && ctx.vault ? ctx.vault.hash(meta.ip) : null,
      // What the visitor ticked, and when (known issue 2.8); only a form that asks for consent keeps it.
      consent: consent ? { text: consent, at: new Date().toISOString() } : null
    }).returning()
    await recordAudit(tx, ctx, { action: 'forms.submit', targetType: 'form', targetId: form.id, summary: `Received a submission of "${form.title}"` })
    // The connected plugins' deliveries, as jobs written with it (decision 0010 point 19).
    if (await queueDeliveries(tx, inserted!)) committedJobs = true
    return inserted!
  })
  // Stored and committed: the worker sends it to the connected plugins, never holding up the answer.
  if (committedJobs) announceJobs(ctx)

  if (notify.length) {
    try {
      const site = await readSiteSettings(ctx.db)
      const replyTo = form.fields.find(field => field.type === 'email' && answers.find(answer => answer.id === field.id)?.value)
      // In each recipient's own language (decision 0018): an editor's admin language, else the site's.
      await sendEmailInLanguages(systemContext(ctx, 'forms', ctx.via), notify, language => ({
        subject: `${form.title} via ${site.siteName}`,
        text: [
          language === 'nl' ? `Een nieuwe inzending van "${form.title}":` : `A new submission of "${form.title}":`,
          '',
          ...answers.flatMap(answer => [`${answer.label}:`, answer.value || '—', '']),
          '—',
          language === 'nl' ? 'Je vindt hem ook onder Formulierinzendingen in je SHADE-beheer.' : 'It is also under Form submissions in your SHADE admin.'
        ].join('\n'),
        ...(replyTo ? { replyTo: answers.find(answer => answer.id === replyTo.id)!.value } : {})
      }), { source: 'forms' })
    } catch (error) {
      console.error(`[forms] the submission of ${row.id} could not be emailed`, error)
    }
  }
  return { ok: true }
}

const toSubmission = (row: typeof formSubmissions.$inferSelect, pageTitles: ReadonlyMap<string, string> = new Map(), deliveries: ReadonlyMap<string, FormSubmission['deliveries']> = new Map()): FormSubmission => ({
  id: row.id,
  formId: row.formId,
  answers: row.answers,
  pageId: row.pageId,
  pageTitle: row.pageId ? pageTitles.get(row.pageId) ?? null : null,
  consent: row.consent ?? null,
  read: row.read,
  deliveries: deliveries.get(row.id) ?? [],
  createdAt: toIso(row.createdAt)
})

/** A form's submissions, newest first. Permission `collections.forms.read`. */
export async function listFormSubmissions(ctx: ServiceContext, formId: string, query: z.input<typeof FormSubmissionQuery>): Promise<Paginated<FormSubmission>> {
  assertCan(ctx.actor, 'collections.forms.read')
  const parsed = parseInput(FormSubmissionQuery, query)
  const key = normalizeUuid(formId)
  if (!key) throw notFound({ key: 'forms.errors.notFound' }, 'Form not found')
  const { limit, offset } = pageOf(parsed)
  const where = parsed.unreadOnly ? and(eq(formSubmissions.formId, key), eq(formSubmissions.read, false)) : eq(formSubmissions.formId, key)
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(formSubmissions).where(where).orderBy(desc(formSubmissions.createdAt), desc(formSubmissions.id)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(formSubmissions).where(where)
  ])
  // "Sent from": the titles of the pages, where they are still on the site (read as the system: addresses are public).
  const pageIds = [...new Set(rows.map(row => row.pageId).filter((id): id is string => !!id))]
  const titles = pageIds.length ? await addressTitles(systemContext(ctx, 'forms.addresses', ctx.via), languagesOf(await readSiteSettings(ctx.db)), pageIds) : new Map<string, string>()
  // What the connected plugins were sent (decision 0010).
  const deliveries = await deliveriesOf(ctx, rows.map(row => row.id))
  return { items: rows.map(row => toSubmission(row, titles, deliveries)), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/**
 * The forms of the submissions screen (decision 8): every form, with its number of submissions and of new ones, and
 * forms deleted since that still have submissions (title null), so those stay reachable until retention removes
 * them or an editor deletes them. Existing forms by title, deleted ones last. Permission `collections.forms.read`.
 */
export async function listSubmissionForms(ctx: ServiceContext): Promise<SubmissionForm[]> {
  assertCan(ctx.actor, 'collections.forms.read')
  const [forms, counts] = await Promise.all([
    ctx.db.select({ id: formsTable.id, title: formsTable.title }).from(formsTable),
    ctx.db.select({
      formId: formSubmissions.formId,
      total: count(),
      unread: sql<number>`count(*) filter (where not ${formSubmissions.read})`.mapWith(Number)
    }).from(formSubmissions).groupBy(formSubmissions.formId)
  ])
  const byForm = new Map(counts.map(row => [row.formId, row]))
  const existing = forms
    .map(form => ({ id: form.id, title: form.title ?? '', deleted: false, total: byForm.get(form.id)?.total ?? 0, unread: byForm.get(form.id)?.unread ?? 0 }))
    .sort((a, b) => (a.title ?? '').localeCompare(b.title ?? ''))
  const known = new Set(forms.map(form => form.id))
  const deleted = counts.filter(row => !known.has(row.formId)).map(row => ({ id: row.formId, title: null, deleted: true, total: row.total, unread: row.unread }))
  return [...existing, ...deleted]
}

/**
 * Deletes every submission of a form, for example of a form that was deleted (decision 8). Permission
 * `collections.forms.delete`. Audited with the number deleted.
 */
export async function deleteFormSubmissions(ctx: ServiceContext, formId: string): Promise<{ deleted: number }> {
  assertCan(ctx.actor, 'collections.forms.delete')
  const key = normalizeUuid(formId)
  if (!key) throw notFound({ key: 'forms.errors.notFound' }, 'Form not found')
  return ctx.db.transaction(async (tx) => {
    const rows = await tx.delete(formSubmissions).where(eq(formSubmissions.formId, key)).returning({ id: formSubmissions.id })
    await recordAudit(tx, ctx, { action: 'forms.submissions.delete', targetType: 'form', targetId: key, summary: `Deleted all ${rows.length} submission(s) of a form`, meta: { count: rows.length } })
    return { deleted: rows.length }
  })
}

/** Every submission of a form as CSV (UTF-8 with BOM for spreadsheets), oldest first. Permission `collections.forms.read`. */
export async function exportFormSubmissions(ctx: ServiceContext, formId: string): Promise<string> {
  assertCan(ctx.actor, 'collections.forms.read')
  const key = normalizeUuid(formId)
  if (!key) throw notFound({ key: 'forms.errors.notFound' }, 'Form not found')
  const rows = await ctx.db.select().from(formSubmissions).where(eq(formSubmissions.formId, key)).orderBy(formSubmissions.createdAt)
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

/**
 * Marks a submission read or unread (the inbox, decision 0010). Permission `collections.forms.read`: reading is what
 * it records. NOT_FOUND for another form's or an unknown submission. Not audited: it changes nothing a visitor sent.
 */
export async function markFormSubmission(ctx: ServiceContext, formId: string, id: string, input: z.input<typeof MarkSubmissionInput>): Promise<FormSubmission> {
  assertCan(ctx.actor, 'collections.forms.read')
  const { read } = parseInput(MarkSubmissionInput, input)
  const form = normalizeUuid(formId)
  const key = normalizeUuid(id)
  const [row] = form && key ? await ctx.db.update(formSubmissions).set({ read }).where(and(eq(formSubmissions.id, key), eq(formSubmissions.formId, form))).returning() : []
  if (!row) throw notFound({ key: 'forms.errors.submissionNotFound' }, 'Submission not found')
  return toSubmission(row, new Map(), await deliveriesOf(ctx, [row.id]))
}

/** Submissions not opened yet, over every form: the sidebar's badge. Permission `collections.forms.read`. */
export async function countUnreadFormSubmissions(ctx: ServiceContext): Promise<{ count: number }> {
  assertCan(ctx.actor, 'collections.forms.read')
  const [row] = await ctx.db.select({ value: count() }).from(formSubmissions).where(eq(formSubmissions.read, false))
  return { count: row?.value ?? 0 }
}

/** Deletes one submission (a visitor's request). Permission `collections.forms.delete`. NOT_FOUND. */
export async function deleteFormSubmission(ctx: ServiceContext, formId: string, id: string): Promise<void> {
  assertCan(ctx.actor, 'collections.forms.delete')
  const form = normalizeUuid(formId)
  const key = normalizeUuid(id)
  await ctx.db.transaction(async (tx) => {
    const [deleted] = form && key ? await tx.delete(formSubmissions).where(and(eq(formSubmissions.id, key), eq(formSubmissions.formId, form))).returning() : []
    if (!deleted) throw notFound({ key: 'forms.errors.submissionNotFound' }, 'Submission not found')
    await recordAudit(tx, ctx, { action: 'forms.submissions.delete', targetType: 'form-submission', targetId: deleted.id, summary: 'Deleted a form submission' })
  })
}
