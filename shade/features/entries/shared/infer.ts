import type { FieldDescriptor, ImageValue, JsonValueType, LinkValue, RichTextValue } from '../../../fields/index.ts'
import type { CollectionConfig } from './define.ts'

/*
 * Type-level mapping from field descriptors to entry data, so `EntryData<typeof teamMembers>` is
 * `{ name: string, email: string | null, department: string | null, skills: string[], … }`.
 * Mirrors the runtime Zod schema built by `buildEntrySchema`.
 */

type ScalarValue<F>
  = F extends { kind: 'text' | 'textarea' | 'email' | 'url' | 'slug' } ? string
    : F extends { kind: 'number' | 'money' } ? number
      : F extends { kind: 'toggle' } ? boolean
        : F extends { kind: 'date' } ? string
          : F extends { kind: 'select', options: readonly { value: infer V }[] } ? V
            : F extends { kind: 'richtext' } ? RichTextValue
              : F extends { kind: 'link' } ? LinkValue
                : F extends { kind: 'image' | 'file' } ? ImageValue
                  : F extends { kind: 'relation', many: true } ? string[]
                    : F extends { kind: 'relation' } ? string
                      : F extends { kind: 'group', fields: infer G extends readonly FieldDescriptor[] } ? InferFields<G>
                        : F extends { kind: 'repeater', fields: infer G extends readonly FieldDescriptor[] } ? InferFields<G>[]
                          : F extends { kind: 'json', valueType: JsonValueType<infer V> } ? V
                            : F extends { kind: 'emails' } ? string[]
                              : unknown

/** Optional scalars are nullable; lists (repeater, many relation) are empty arrays instead; toggles default false. */
type FieldValue<F>
  = F extends { kind: 'repeater' | 'group' | 'toggle' | 'emails' } | { kind: 'relation', many: true } ? ScalarValue<F>
    : F extends { required: true } ? ScalarValue<F>
      : ScalarValue<F> | null

/** Data object for a list of fields. */
export type InferFields<F extends readonly FieldDescriptor[]> = {
  [K in F[number] as K['name']]: FieldValue<K>
}

/**
 * A plugin's settings (`getPluginSettings<InferSettings<typeof SETTINGS_FIELDS>>`): as `InferFields`, but a field with a
 * `defaultValue` is never null, since a setting left empty or cleared reads as its default.
 */
export type InferSettings<F extends readonly FieldDescriptor[]> = {
  [K in F[number] as K['name']]: K extends { defaultValue: NonNullable<unknown> } ? NonNullable<FieldValue<K>> : FieldValue<K>
}

/** Entry data of a collection: `EntryData<typeof pages>`. */
export type EntryData<C> = C extends CollectionConfig<string, infer F> ? InferFields<F> : never
