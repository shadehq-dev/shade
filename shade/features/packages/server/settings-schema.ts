import { type FieldDescriptor, buildEntrySchema } from '../../../modules/content/entries/shared/index.ts'

/**
 * The check for values of fields a module declares: its settings, and a dashboard card's settings (decision 0012 point 22).
 * `draft` accepts incomplete values, `publish` needs every required field, `patch` takes only the keys sent.
 */
export const settingsSchema = (fields: readonly FieldDescriptor[], mode: 'draft' | 'publish' | 'patch') =>
  buildEntrySchema({ fields }, mode)
