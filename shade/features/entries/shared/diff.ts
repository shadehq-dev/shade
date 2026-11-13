import * as z from 'zod'
import { MessageParams } from '../../../kernel/common.ts'

/**
 * A text the admin shows of a change: by its translation key (decision 0004 point 19, a plugin's under its own name) with its
 * values when the admin has it, else `message` as it is (an element's tag, a component's name, an English word).
 */
export const ChangeText = z.object({
  message: z.string().max(200),
  key: z.string().max(200).optional(),
  params: MessageParams.optional()
})
export type ChangeText = z.infer<typeof ChangeText>

/** The most changes of one value a comparison lists; past it, `more` says how many were left out. */
export const MAX_VALUE_CHANGES = 200

/**
 * One change inside a json field's value, as the plugin checking the field describes it (its check's `changes`): a
 * part added, removed, moved or changed, what the part is (`label`), a few of its words (`excerpt`) and, for a change,
 * what changed in it (`details`). Plain data: core shows it as it is.
 */
export const ValueChange = z.object({
  kind: z.enum(['added', 'removed', 'moved', 'changed']),
  label: ChangeText,
  excerpt: z.string().max(200).optional(),
  details: z.array(ChangeText).max(50).optional()
})
export type ValueChange = z.infer<typeof ValueChange>

/**
 * What changed between two values of a json field (its check's `changes`): at most `MAX_VALUE_CHANGES` changes, how
 * many more there were, and a note shown under them (what the value doesn't hold, such as the site's styles).
 */
export const ValueChanges = z.object({
  changes: z.array(ValueChange).max(MAX_VALUE_CHANGES),
  more: z.number().int().min(0),
  note: ChangeText.optional()
})
export type ValueChanges = z.infer<typeof ValueChanges>

/**
 * One difference between two versions of an entry (version history, reviews, AI changes; the server's
 * `compareEntryVersions`). `labels` are the field labels from the collection root (a group's fields:
 * `['SEO', 'SEO title']`). A json field whose check describes its changes lists them (`value`, decision 0005); any other
 * field (a repeater, a relation, a link…) is changed as a whole.
 */
export type FieldChange
  = | { kind: 'field', path: string[], labels: string[] }
    | { kind: 'value', path: string[], labels: string[], changes: ValueChange[], more: number, note?: ChangeText }
