import * as z from 'zod'
import { Id, ListQuery, Timestamp } from '../../../kernel/common.ts'
import { ConsentText, GivenConsent } from '../../consent/shared/consent.ts'

/*
 * The form builder (decision 0010): editors build forms in the `forms` collection; a page shows one; what
 * visitors send is kept as submissions.
 */

/** A field's type. A choice is a `select` (a list) or a `radio` (radio buttons in a fieldset), with the same `options`. */
export const FormFieldType = z.enum(['text', 'textarea', 'email', 'phone', 'number', 'date', 'select', 'radio', 'checkbox'])
export type FormFieldType = z.infer<typeof FormFieldType>

/** One field of a published form, as the site renders it. */
export interface PublishedFormField {
  id: string
  label: string
  type: FormFieldType
  required: boolean
  /** Choices of a `select` or `radio`, one per line in the editor. */
  options: string[]
  help: string
}

/** A published form, as the site renders it (without where submissions are emailed). */
export interface PublishedForm {
  id: string
  title: string
  fields: PublishedFormField[]
  submitLabel: string
  successMessage: string
  /** The consent checkbox's text; null: no checkbox. Visitors must tick it (decision 9). */
  consent: string | null
}

/** What a form on a page posts. Untrusted: from anonymous visitors. */
export const FormSubmitInput = z.object({
  /** Values by field id. Checked against the form's fields by the service. */
  values: z.record(z.string().max(64), z.union([z.string().max(10_000), z.boolean()])),
  pageId: Id.optional(),
  /** Honeypot: people leave it empty; filled-in submissions are dropped quietly. */
  website: z.string().max(500).optional(),
  /** Milliseconds the form was open; very fast submissions are bots. */
  elapsedMs: z.number().int().min(0).optional(),
  /** The consent checkbox's text, when the visitor ticked it (kept with the submission). */
  consent: ConsentText.optional()
})
export type FormSubmitInput = z.infer<typeof FormSubmitInput>

export const FormSubmission = z.object({
  id: Id,
  formId: Id,
  answers: z.array(z.object({ id: z.string(), label: z.string(), value: z.string() })),
  pageId: Id.nullable(),
  /** The title of the page it was sent from, when that page still exists. */
  pageTitle: z.string().nullable(),
  /** The consent the visitor gave with it, if the form asked. */
  consent: GivenConsent.nullable(),
  /** Opened in the admin. */
  read: z.boolean(),
  /**
   * What the plugins connected to the form were sent (decision 0010): delivered; failed (the error is in the error
   * log), which the screen offers to send again; or sending, while the plugin's handler runs.
   */
  deliveries: z.array(z.object({ plugin: z.string(), status: z.enum(['delivered', 'failed', 'sending', 'queued']), at: Timestamp })),
  createdAt: Timestamp
})
export type FormSubmission = z.infer<typeof FormSubmission>

/**
 * A submission as a connected plugin receives it (`forms.onSubmission`, decision 0010): the form and its fields'
 * answers, as stored. Personal data: whatever the plugin keeps of it must be in its `personalData`.
 */
export interface PluginFormSubmission {
  id: string
  formId: string
  /** The form's name when it was sent. */
  formTitle: string
  /** One per field, in the form's order: its id (`f0`, `f1`…), label and value (`''` when left empty). */
  fields: { id: string, label: string, value: string }[]
  /** The published page it was sent from, if known. */
  pageId: string | null
  /** The consent the visitor gave with it, if the form asked. */
  consent: GivenConsent | null
  createdAt: string
}

/** The plugins of a form (decision 0010): those connected to it, and those that could be. */
export interface FormPlugins {
  /** Connected plugins; `on` false while one is switched off or not loaded (it then receives nothing). */
  connected: { plugin: string, on: boolean, connectedAt: string }[]
  /** Plugins that can receive submissions (their manifest has `forms.onSubmission`) and are not connected yet. */
  available: string[]
}

/** Connects a plugin to a form, or names the plugin to send a submission to again. */
export const FormPluginInput = z.object({ plugin: z.string().min(1).max(100) })
export type FormPluginInput = z.infer<typeof FormPluginInput>

export const FormSubmissionQuery = ListQuery.pick({ page: true, perPage: true }).extend({
  /** Only submissions not opened yet. */
  unreadOnly: z.union([z.boolean(), z.stringbool()]).optional()
})

/** A form in the submissions screen's selector: existing forms, and deleted ones that still have submissions. */
export interface SubmissionForm {
  id: string
  /** Null for a deleted form. */
  title: string | null
  deleted: boolean
  total: number
  unread: number
}

/** Marks a submission read or unread. */
export const MarkSubmissionInput = z.object({ read: z.boolean() })

/** A form entry's data, as stored. */
export type FormData = { title?: string, fields?: { label?: string, type?: string, required?: boolean, options?: string | null, help?: string | null }[], submitLabel?: string, successMessage?: string, consent?: string | null, notify?: string | null }

/**
 * A form's data as the site shows it. Fields are keyed by position (`f0`, `f1`…): the site and the service both read
 * the published version, and repeater rows get new ids with every version. Answers keep their label as well.
 */
export function toPublicForm(id: string, data: FormData): PublishedForm {
  return {
    id,
    title: data.title ?? '',
    fields: (data.fields ?? []).map((field, index): PublishedFormField => ({
      id: `f${index}`,
      label: field.label ?? '',
      type: FormFieldType.safeParse(field.type).data ?? 'text',
      required: !!field.required,
      options: (field.options ?? '').split('\n').map(option => option.trim()).filter(Boolean),
      help: field.help ?? ''
    })),
    submitLabel: data.submitLabel ?? '',
    successMessage: data.successMessage ?? '',
    consent: data.consent?.trim() || null
  }
}
