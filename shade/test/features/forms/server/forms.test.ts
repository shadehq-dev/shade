// Users tells email which language an editor chose (registered at load, as in the API).
import '../../../../features/team/server/kept-data.ts'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { loadEntryProbe, PAGES, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { visitorKey } from '../../../../kernel/visitors.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import type { EmailDriver } from '../../../../features/email/server/drivers/types.ts'
import { updateEmailSettings } from '../../../../features/email/server/email.ts'
// Pages get their addresses from a plugin's address source (decision 0013), as in the API.
import '../../../../features/paths/server/index.ts'
import { createEntry, getEntry, publishEntry, saveEntry, deleteEntry } from '../../../../features/entries/server/collections.ts'
import { eq } from 'drizzle-orm'
import { runQueuedJobs } from '../../../../features/queue/server/index.ts'
import { countUnreadFormSubmissions, deleteFormSubmission, deleteFormSubmissions, exportFormSubmissions, findPublishedForms, listFormSubmissions, listPublishedForms, listSubmissionForms, markFormSubmission, readPublishedForm, submitForm } from '../../../../features/forms/server/forms.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

describe('form builder', () => {
  let test: TestDatabase
  let sent: Parameters<EmailDriver['send']>[0][]

  beforeAll(async () => {
    test = await createTestDatabase()
    // Pages with addresses, for where a submission came from: the entry-probe fixture's.
    await loadEntryProbe(test.db)
    await test.db.insert(tables.settings).values({
      id: 1,
      values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [] }, defaultSeo: { titleTemplate: '%s' } } as never
    })
  })
  afterAll(async () => {
    resetEntryProbe()
    await test.drop()
  })
  beforeEach(async () => {
    sent = []
    await test.db.delete(tables.formSubmissions)
  })

  const ctx = (role: 'admin' | 'editor' | 'ai' | null = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: role ? { id: SYSTEM_ACTOR_ID, role, name: 'CLI' } : null,
    via: role ? 'admin' : 'api',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    vault: createVault('a-test-secret-that-is-long-enough-to-use'),
    mail: { send: async (message) => {
      sent.push(message)
    } }
  })

  /** A published form: name, email, a choice and a required checkbox. Returns its id and field ids by label. */
  async function form(publish = true, consent: string | null = null) {
    await updateEmailSettings(ctx(), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@voorbeeld.test', smtp: { host: 'smtp.voorbeeld.test', port: 587, secure: false, username: '' } })
    const entry = await createEntry(ctx(), 'forms', { data: {
      title: 'Aanmelden',
      fields: [
        { label: 'Naam', type: 'text', required: true },
        { label: 'E-mail', type: 'email', required: true },
        { label: 'Dag', type: 'select', required: false, options: 'Zaterdag\nZondag' },
        { label: 'Akkoord', type: 'checkbox', required: true }
      ],
      submitLabel: 'Aanmelden',
      successMessage: 'Dank je!',
      ...(consent ? { consent } : {}),
      notify: 'info@voorbeeld.test, niet-een-adres'
    } })
    if (publish) await publishEntry(ctx(), 'forms', entry.id, {})
    const ids = Object.fromEntries((entry.data.fields as { label: string }[]).map((field, index) => [field.label, `f${index}`]))
    return { id: entry.id, ids }
  }

  it('gives the published forms, in each language, to build a form from (editor plan C5c)', async () => {
    const { id } = await form()
    const { id: draft } = await form(false)
    expect(await listPublishedForms(ctx())).toEqual([{ id, title: 'Aanmelden' }])
    const read = await readPublishedForm(ctx(), id)
    expect(read.form.fields.map(field => [field.id, field.label, field.required])).toEqual([['f0', 'Naam', true], ['f1', 'E-mail', true], ['f2', 'Dag', false], ['f3', 'Akkoord', true]])
    expect(read.translations).toEqual({})
    await expect(readPublishedForm(ctx(), draft)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // For a check, by the ids as given: published forms only, an id that is no uuid left out.
    const found = await findPublishedForms(ctx().db, [id.toUpperCase(), draft, 'not-an-id'])
    expect([...found.keys()]).toEqual([id.toUpperCase()])
    expect(found.get(id.toUpperCase())!.fields.map(field => [field.id, field.required])).toEqual([['f0', true], ['f1', true], ['f2', false], ['f3', true]])
    expect(found.get(id.toUpperCase())!.consent).toBeNull()
  })

  it('gives a database failure as it is, never as "Form not found" (mess review 4d)', async () => {
    const { id } = await form()
    const gone = await createTestDatabase()
    await gone.drop()
    const error = await submitForm(Object.create(ctx(null), { db: { value: gone.db } }) as ServiceContext, id, { values: {}, elapsedMs: 9000 }, { ip: null }).catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('takes a valid submission of a published form, and emails it', async () => {
    const { id, ids } = await form(true, 'Ik ga akkoord.')
    const values = { [ids.Naam!]: 'Ann', [ids['E-mail']!]: 'ann@example.org', [ids.Dag!]: 'Zondag', [ids.Akkoord!]: true, extra: 'ignored' }
    expect(await submitForm(ctx(null), id, { values, elapsedMs: 9000, consent: 'Ik ga akkoord.' }, { ip: '203.0.113.5' })).toEqual({ ok: true })

    const [row] = await test.db.select().from(tables.formSubmissions)
    // The consent the visitor ticked is kept with the submission (known issue 2.8).
    expect(row!.consent).toMatchObject({ text: 'Ik ga akkoord.', at: expect.any(String) })
    expect(row!.answers).toEqual([
      { id: ids.Naam, label: 'Naam', value: 'Ann' },
      { id: ids['E-mail'], label: 'E-mail', value: 'ann@example.org' },
      { id: ids.Dag, label: 'Dag', value: 'Zondag' },
      { id: ids.Akkoord, label: 'Akkoord', value: 'yes' }
    ])
    // The address as a key for submissions alone (`visitorKey`), never the address.
    expect(row!.ipHash).toBe(visitorKey({ vault: createVault('a-test-secret-that-is-long-enough-to-use') }, 'forms.submissions', '203.0.113.5'))
    expect(row!.ipHash).not.toContain('203.0.113.5')
    await vi.waitFor(() => expect(sent).toMatchObject([{ to: ['info@voorbeeld.test'], subject: 'Aanmelden via Voorbeeld', replyTo: 'ann@example.org' }]))
  })

  it('answers the visitor without waiting for the notification email', async () => {
    const { id, ids } = await form()
    let release: () => void = () => {}
    const hanging = new Promise<void>((resolve) => {
      release = resolve
    })
    // A mail server that does not answer: the visitor's answer never waits on it.
    const slow: ServiceContext = Object.create(ctx(null), { mail: { value: { send: async (message: Parameters<EmailDriver['send']>[0]) => {
      await hanging
      sent.push(message)
    } } } })
    const values = { [ids.Naam!]: 'Ann', [ids['E-mail']!]: 'ann@example.org', [ids.Akkoord!]: true }
    expect(await submitForm(slow, id, { values, elapsedMs: 9000 }, { ip: null })).toEqual({ ok: true })
    expect(sent).toEqual([])
    release()
    await vi.waitFor(() => expect(sent).toHaveLength(1))
  })

  it('takes a choice made on a page in another language, and stores it in the default language', async () => {
    await test.db.update(tables.settings).set({ values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [{ code: 'en', visible: true }] }, defaultSeo: { titleTemplate: '%s' } } as never }).where(eq(tables.settings.id, 1))
    const { id, ids } = await form()
    const entry = await saveEntry(ctx(), 'forms', id, {
      data: { fields: (await formFields(id)).map(field => ({ id: field.id, label: field.label === 'Dag' ? 'Day' : field.label, ...(field.label === 'Dag' ? { options: ['Saturday', 'Sunday'].join('\n') } : {}) })) },
      baseVersionId: (await publishedVersionOf(id)),
      locale: 'en'
    })
    await publishEntry(ctx(), 'forms', id, { versionId: entry.meta.latestVersionId! })
    const values = (day: string) => ({ [ids.Naam!]: 'Ann', [ids['E-mail']!]: 'ann@example.org', [ids.Dag!]: day, [ids.Akkoord!]: true })
    // Choices are translated line by line (decision 7): another number of lines is refused.
    const fields = await formFields(id)
    await expect(saveEntry(ctx(), 'forms', id, {
      data: { fields: fields.map(field => ({ id: field.id, ...(field.label === 'Dag' ? { options: ['Saturday', 'Sunday', 'Monday'].join('\n') } : {}) })) },
      baseVersionId: entry.meta.latestVersionId,
      locale: 'en'
    })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.fields.2.options' }] })

    // The visitor on the English page picks "Sunday": accepted, and kept as the default language's "Zondag".
    expect(await submitForm(ctx(null), id, { values: values('Sunday'), elapsedMs: 9000 }, { ip: null })).toEqual({ ok: true })
    // The Dutch page still works, and a choice that is in no language is still refused.
    expect(await submitForm(ctx(null), id, { values: values('Zaterdag'), elapsedMs: 9000 }, { ip: null })).toEqual({ ok: true })
    await expect(submitForm(ctx(null), id, { values: values('Monday'), elapsedMs: 9000 }, { ip: null })).rejects.toMatchObject({ code: 'VALIDATION' })
    const days = (await test.db.select().from(tables.formSubmissions)).map(row => (row.answers as { id: string, value: string }[]).find(answer => answer.id === ids.Dag)!.value)
    expect(days.sort()).toEqual(['Zaterdag', 'Zondag'])
    await test.db.update(tables.settings).set({ values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [] }, defaultSeo: { titleTemplate: '%s' } } as never }).where(eq(tables.settings.id, 1))
  })

  /** The stored fields of a form (with their item ids), for saving a translation. */
  async function formFields(id: string): Promise<{ id: string, label: string }[]> {
    const entry = await getEntry(ctx(), 'forms', id)
    return entry.data.fields as { id: string, label: string }[]
  }
  async function publishedVersionOf(id: string): Promise<string> {
    return (await getEntry(ctx(), 'forms', id)).meta.latestVersionId!
  }

  it('refuses a value its field kind does not take, each with its own message', async () => {
    const entry = await createEntry(ctx(), 'forms', { data: {
      title: 'Contact',
      fields: [
        { label: 'E-mail', type: 'email', required: false },
        { label: 'Telefoon', type: 'phone', required: false },
        { label: 'Aantal', type: 'number', required: false },
        { label: 'Datum', type: 'date', required: false }
      ],
      submitLabel: 'Verstuur',
      successMessage: 'Dank je!'
    } })
    await publishEntry(ctx(), 'forms', entry.id, {})
    const submit = (values: Record<string, string>) => submitForm(ctx(null), entry.id, { values, elapsedMs: 9000 }, { ip: null })
    await expect(submit({ f0: 'geen adres', f1: 'x', f2: 'veel', f3: '31-02' })).rejects.toMatchObject({ code: 'VALIDATION', issues: [
      { path: 'values.f0', message: 'Not a valid email address', key: 'forms.errors.invalidEmail' },
      { path: 'values.f1', message: 'Not a valid phone number', key: 'forms.errors.invalidPhone' },
      { path: 'values.f2', message: 'Not a valid number', key: 'forms.errors.invalidNumber' },
      { path: 'values.f3', message: 'Not a valid date', key: 'forms.errors.invalidDate' }
    ] })
  })

  it('takes a radio field: its choices, required, kept, emailed and exported as the chosen label', async () => {
    await updateEmailSettings(ctx(), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@voorbeeld.test', smtp: { host: 'smtp.voorbeeld.test', port: 587, secure: false, username: '' } })
    const entry = await createEntry(ctx(), 'forms', { data: {
      title: 'Contact',
      fields: [{ label: 'Onderwerp', type: 'radio', required: true, options: 'Een vraag\nEen demo' }],
      submitLabel: 'Verstuur',
      successMessage: 'Dank je!',
      notify: 'info@voorbeeld.test'
    } })
    await publishEntry(ctx(), 'forms', entry.id, {})
    const read = await readPublishedForm(ctx(), entry.id)
    expect(read.form.fields).toEqual([expect.objectContaining({ id: 'f0', type: 'radio', required: true, options: ['Een vraag', 'Een demo'] })])

    const submit = (values: Record<string, string>) => submitForm(ctx(null), entry.id, { values, elapsedMs: 9000 }, { ip: null })
    await expect(submit({})).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'values.f0', message: 'Required' }] })
    await expect(submit({ f0: 'Iets anders' })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'values.f0', message: 'Not a valid choice' }] })
    expect(await submit({ f0: 'Een demo' })).toEqual({ ok: true })

    const [row] = await test.db.select().from(tables.formSubmissions)
    expect(row!.answers).toEqual([{ id: 'f0', label: 'Onderwerp', value: 'Een demo' }])
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    expect(JSON.stringify(sent[0])).toContain('Een demo')
    const csv = await exportFormSubmissions(ctx('editor'), entry.id)
    expect(csv.replace('﻿', '').trim().split('\r\n')[1]).toMatch(/,Een demo$/)
    // Taking every visitor's answers leaves a trace: who exported which form, and how many submissions.
    const exported = (await test.db.select().from(tables.auditLog)).filter(row => row.action === 'forms.submissions.export')
    expect(exported).toMatchObject([{ targetType: 'form', targetId: entry.id, meta: { count: 1 } }])
  })

  it('refuses missing and wrong values, and unpublished forms; drops bots quietly', async () => {
    const { id, ids } = await form()
    const issues = await submitForm(ctx(null), id, { values: { [ids['E-mail']!]: 'geen adres', [ids.Dag!]: 'Maandag' }, elapsedMs: 9000 }, { ip: null }).catch((error: { issues: { path: string }[] }) => error.issues.map(issue => issue.path))
    expect(issues).toEqual([`values.${ids.Naam}`, `values.${ids['E-mail']}`, `values.${ids.Dag}`, `values.${ids.Akkoord}`])

    await submitForm(ctx(null), id, { values: {}, website: 'spam.example', elapsedMs: 9000 }, { ip: null })
    await submitForm(ctx(null), id, { values: {}, elapsedMs: 100 }, { ip: null })
    // A client that leaves out the time the form was open is treated as too fast (the site always sends it).
    expect(await submitForm(ctx(null), id, { values: { [ids.Naam!]: 'Ann', [ids['E-mail']!]: 'ann@example.org', [ids.Dag!]: 'Zondag', [ids.Akkoord!]: true } }, { ip: null })).toEqual({ ok: true })
    expect(await test.db.select().from(tables.formSubmissions)).toHaveLength(0)

    const draft = await form(false)
    await expect(submitForm(ctx(null), draft.id, { values: {}, elapsedMs: 9000 }, { ip: null })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('lists, exports and deletes submissions for editors only', async () => {
    const { id, ids } = await form()
    const values = (name: string) => ({ [ids.Naam!]: name, [ids['E-mail']!]: 'ann@example.org', [ids.Akkoord!]: true })
    await submitForm(ctx(null), id, { values: values('Ann'), elapsedMs: 9000 }, { ip: null })
    await submitForm(ctx(null), id, { values: values('=HYPERLINK("x")'), elapsedMs: 9000 }, { ip: null })

    const list = await listFormSubmissions(ctx('editor'), id, {})
    expect(list.items.map(item => item.answers[0]!.value)).toEqual(['=HYPERLINK("x")', 'Ann'])
    await expect(listFormSubmissions(ctx('ai'), id, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })

    const csv = await exportFormSubmissions(ctx('editor'), id)
    const lines = csv.replace('﻿', '').trim().split('\r\n')
    expect(lines[0]).toBe('Sent,Naam,E-mail,Dag,Akkoord')
    expect(lines[1]).toMatch(/,Ann,ann@example.org,,yes$/)
    // A value that would be a spreadsheet formula is defused.
    expect(lines[2]).toContain('"\'=HYPERLINK(""x"")"')

    await deleteFormSubmission(ctx('editor'), id, list.items[0]!.id)
    expect((await listFormSubmissions(ctx(), id, {})).total).toBe(1)
    await expect(deleteFormSubmission(ctx(), id, list.items[0]!.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('is an inbox: new submissions are marked, counted and can be read or unread (decision 0010)', async () => {
    const { id, ids } = await form()
    const values = (name: string) => ({ [ids.Naam!]: name, [ids['E-mail']!]: 'ann@example.org', [ids.Akkoord!]: true })
    await submitForm(ctx(null), id, { values: values('Ann'), elapsedMs: 9000 }, { ip: null })
    await submitForm(ctx(null), id, { values: values('Bob'), elapsedMs: 9000 }, { ip: null })
    expect(await countUnreadFormSubmissions(ctx('editor'))).toEqual({ count: 2 })

    const [newest] = (await listFormSubmissions(ctx('editor'), id, {})).items
    expect(newest).toMatchObject({ read: false })
    expect(await markFormSubmission(ctx('editor'), id, newest!.id, { read: true })).toMatchObject({ read: true })
    expect(await countUnreadFormSubmissions(ctx('editor'))).toEqual({ count: 1 })
    expect((await listFormSubmissions(ctx('editor'), id, { unreadOnly: true })).items.map(item => item.answers[0]!.value)).toEqual(['Ann'])
    await markFormSubmission(ctx('editor'), id, newest!.id, { read: false })
    expect(await countUnreadFormSubmissions(ctx('editor'))).toEqual({ count: 2 })

    await expect(markFormSubmission(ctx('ai'), id, newest!.id, { read: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(markFormSubmission(ctx('editor'), crypto.randomUUID(), newest!.id, { read: true })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('emails each recipient in their own language: the choice of an editor, else the site language', async () => {
    const { id, ids } = await form()
    await test.db.insert(tables.teamMembers).values({ email: 'info@voorbeeld.test', name: 'Info', role: 'editor', locale: 'en' })
    try {
      await submitForm(ctx(null), id, { values: { [ids.Naam!]: 'Ann', [ids['E-mail']!]: 'ann@example.org', [ids.Akkoord!]: true }, elapsedMs: 9000 }, { ip: null })
      await vi.waitFor(() => expect(sent[0]?.text).toContain('A new submission of "Aanmelden"'))
    } finally {
      await test.db.delete(tables.teamMembers)
    }
  })

  it('emails the wording an admin edited in the recipient\'s language, else the default (decision 0010 point 30)', async () => {
    const { id, ids } = await form()
    await test.db.insert(tables.emailTemplates).values({ template: 'forms.submission', language: 'nl', subject: 'Nieuw: {form}', body: '{answers}\n\nZie {siteName}.' })
    const [member] = await test.db.insert(tables.teamMembers).values({ email: 'info@voorbeeld.test', name: 'Info', role: 'editor', locale: 'en' }).returning()
    const submit = () => submitForm(ctx(null), id, { values: { [ids.Naam!]: 'Ann', [ids['E-mail']!]: 'ann@example.org', [ids.Akkoord!]: true }, elapsedMs: 9000 }, { ip: null })
    try {
      await submit()
      await vi.waitFor(() => expect(sent[0]?.subject).toBe('Aanmelden via Voorbeeld'))
      await test.db.update(tables.teamMembers).set({ locale: 'nl' }).where(eq(tables.teamMembers.id, member!.id))
      await submit()
      await vi.waitFor(() => expect(sent[1]).toMatchObject({ subject: 'Nieuw: Aanmelden', text: expect.stringMatching(/^Naam:\nAnn\n\n[\s\S]*\n\nZie Voorbeeld\.$/) }))
    } finally {
      await test.db.delete(tables.teamMembers)
      await test.db.delete(tables.emailTemplates)
    }
  })

  it('requires the consent a form asks for, and keeps only its own text (decision 9)', async () => {
    const { id, ids } = await form(true, 'Ik ga akkoord met de privacyverklaring.')
    const values = { [ids.Naam!]: 'Ann', [ids['E-mail']!]: 'ann@example.org', [ids.Akkoord!]: true }
    await expect(submitForm(ctx(null), id, { values, elapsedMs: 9000 }, { ip: null })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'consent' }] })
    await expect(submitForm(ctx(null), id, { values, elapsedMs: 9000, consent: 'Iets anders' }, { ip: null })).rejects.toMatchObject({ code: 'VALIDATION' })
    await submitForm(ctx(null), id, { values, elapsedMs: 9000, consent: 'Ik ga akkoord met de privacyverklaring.' }, { ip: null })
    // A form that asks for nothing keeps nothing, whatever is sent.
    const plain = await form()
    await submitForm(ctx(null), plain.id, { values: { [plain.ids.Naam!]: 'Bob', [plain.ids['E-mail']!]: 'bob@example.org', [plain.ids.Akkoord!]: true }, elapsedMs: 9000, consent: 'Verzonnen' }, { ip: null })
    const rows = await test.db.select().from(tables.formSubmissions)
    expect(rows.map(row => row.consent?.text ?? null).sort()).toEqual(['Ik ga akkoord met de privacyverklaring.', null])
  })

  it('keeps the page a submission came from only when it is a published page, and names it', async () => {
    const { id, ids } = await form()
    const values = { [ids.Naam!]: 'Ann', [ids['E-mail']!]: 'ann@example.org', [ids.Akkoord!]: true }
    const page = await createEntry(ctx(), PAGES, { data: { title: 'Contact', slug: `contact-${Date.now()}` } })
    await submitForm(ctx(null), id, { values, elapsedMs: 9000, pageId: page.id }, { ip: null })
    await publishEntry(ctx(), PAGES, page.id, {})
    // Its address is stored by the path moves' delivery, on the worker (decision 0051).
    await runQueuedJobs(ctx())
    await submitForm(ctx(null), id, { values, elapsedMs: 9000, pageId: page.id }, { ip: null })
    await submitForm(ctx(null), id, { values, elapsedMs: 9000, pageId: '6d7f9a10-0000-4000-8000-000000000000' }, { ip: null })
    const items = (await listFormSubmissions(ctx('editor'), id, {})).items
    expect(items.map(item => item.pageTitle).sort()).toEqual(['Contact', null, null])
  })

  it('keeps the submissions of a deleted form reachable until they are deleted (decision 8)', async () => {
    const { id, ids } = await form()
    await submitForm(ctx(null), id, { values: { [ids.Naam!]: 'Ann', [ids['E-mail']!]: 'ann@example.org', [ids.Akkoord!]: true }, elapsedMs: 9000 }, { ip: null })
    expect(await listSubmissionForms(ctx('editor'))).toContainEqual({ id, title: 'Aanmelden', deleted: false, total: 1, unread: 1 })

    await publishEntry(ctx(), 'forms', id, {})
    const { unpublishEntry } = await import('../../../../features/entries/server/collections.ts')
    await unpublishEntry(ctx(), 'forms', id)
    await deleteEntry(ctx(), 'forms', id)
    expect(await listSubmissionForms(ctx('editor'))).toContainEqual({ id, title: null, deleted: true, total: 1, unread: 1 })
    expect((await listFormSubmissions(ctx('editor'), id, {})).total).toBe(1)

    await expect(deleteFormSubmissions(ctx('ai'), id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await deleteFormSubmissions(ctx('editor'), id)).toEqual({ deleted: 1 })
    expect((await listSubmissionForms(ctx('editor'))).find(entry => entry.id === id)).toBeUndefined()
  })
})
