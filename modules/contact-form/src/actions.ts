/** The module's permission names, registered at runtime by the loader (manifest `permissions`). */
export const CONTACT_FORM_ACTIONS = [
  'contact-form.submissions.read',
  'contact-form.submissions.manage'
] as const

// Type-level registration: makes `can(actor, 'contact-form.submissions.read')` type-check everywhere.
declare module '@shadecms/shade/schema' {
  interface ActionRegistry {
    'contact-form.submissions.read': true
    'contact-form.submissions.manage': true
  }
}
