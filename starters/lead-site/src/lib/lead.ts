/*
 * The lead form, as the page draws it and sends it: browser-safe, no SHADE package needed. The form is one the forms
 * plugin publishes (its route `GET /published/:key`); what a visitor sends goes to its route `POST /submit`, by each
 * field's key, with what SHADE's spam check reads (the hidden `website` field and how long the page was open) and the
 * consent text the visitor ticked.
 */

/** A field's kind, as the forms plugin names it. */
export type FieldKind = 'text' | 'textarea' | 'email' | 'phone' | 'number' | 'date' | 'select' | 'radio' | 'checkbox'

/** A published form, as the forms plugin's `GET /published/:key` answers. */
export interface LeadForm {
  id: string
  key: string
  title: string
  fields: {
    key: string
    label: string
    kind: FieldKind
    /** HTML's autocomplete name (`email`, `name`, `tel`…), or none. */
    role: string | null
    required: boolean
    help: string
    choices: { key: string, label: string }[]
  }[]
  submitLabel: string
  successMessage: string
  /** The consent box's text; null: the form asks for none. */
  consent: string | null
}

/** The `type` of an `<input>` for a one-line kind: a number as text, so a comma is fine. */
export const INPUT_TYPES: Partial<Record<FieldKind, 'text' | 'email' | 'tel' | 'date'>> = { text: 'text', number: 'text', email: 'email', phone: 'tel', date: 'date' }

/** What a filled-in form gives: each named control's value (a ticked checkbox `true`, an unticked one `false`). */
export type FormValues = Record<string, string | boolean>

/**
 * The body of `POST /submit`: the form's id, every field's value by key (fields left out are not sent), the hidden
 * `website` field, how long the page was open, the ticked consent box's text and the page's language.
 */
export function submission(form: LeadForm, values: FormValues, page: { openedAt: number, now: number, language: string }): Record<string, string | boolean | number> {
  const body: Record<string, string | boolean | number> = {
    form: form.id,
    website: typeof values.website === 'string' ? values.website : '',
    elapsedMs: Math.max(0, page.now - page.openedAt),
    language: page.language
  }
  for (const field of form.fields) {
    const value = values[field.key]
    if (field.kind === 'checkbox') body[field.key] = value === true
    else if (typeof value === 'string') body[field.key] = value
  }
  if (form.consent && values.consent === true) body.consent = form.consent
  return body
}

/** How a send went, by the answer's status: sent; refused (a value the form doesn't take); busy (sent too often); failed. */
export type Outcome = 'sent' | 'refused' | 'busy' | 'failed'

export function outcomeOf(status: number): Outcome {
  if (status >= 200 && status < 300) return 'sent'
  if (status === 429) return 'busy'
  if (status === 400 || status === 422) return 'refused'
  return 'failed'
}
