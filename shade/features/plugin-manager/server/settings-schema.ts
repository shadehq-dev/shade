import { type CollectionConfig, type FieldDescriptor, buildEntrySchema } from '../../entries/shared/index.ts'

/**
 * The check for values of fields a plugin declares: its settings, and a dashboard module's settings (decision 0009 point 22).
 * `draft` accepts incomplete values, `publish` needs every required field, `patch` takes only the keys sent.
 */
export const settingsSchema = (fields: readonly FieldDescriptor[], mode: 'draft' | 'publish' | 'patch') =>
  buildEntrySchema({ slug: 'plugin-settings', labels: { singular: 'Settings', plural: 'Settings' }, fields } as unknown as CollectionConfig, mode)
