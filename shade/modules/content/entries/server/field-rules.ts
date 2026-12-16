import type { ServiceContext } from '../../../../kernel/context.ts'
import { INVALID_INPUT, validation } from '../../../../kernel/errors.ts'
import { fieldRulesOf } from '../shared/permissions.ts'
import type { ValidationIssue } from '../../../../kernel/common.ts'
import { stableJson } from '../../../../kernel/canonical-json.ts'
import type { Data } from './mapping.ts'
import type { Model } from './model.ts'
import type { Translations } from './translations.ts'

/*
 * Field rules of custom roles (decision 0010 point 18), as the entry services apply them: a hidden field is left out of
 * everything the admin's API reads, and a read-only or hidden field keeps what it holds on every write. Rules are per
 * top-level field: the fields inside a group, repeater or blocks field follow theirs. The content API (published
 * content) never applies them: they are about team members.
 */

/** What an actor may not do with a collection's fields: those it may not see, and those it may not change (both kinds). */
export interface FieldGuard {
  hidden: ReadonlySet<string>
  /** Read only or hidden. */
  locked: ReadonlySet<string>
}

const OPEN: FieldGuard = { hidden: new Set(), locked: new Set() }

/** The actor's field rules on `model`, for its fields as they are now (a rule for a field since removed does nothing). */
export function fieldGuardOf(ctx: Pick<ServiceContext, 'actor'>, model: Model): FieldGuard {
  const rules = fieldRulesOf(ctx.actor, model.slug)
  const names = model.fields.map(field => field.name).filter(name => rules[name])
  if (!names.length) return OPEN
  return { hidden: new Set(names.filter(name => rules[name] === 'hidden')), locked: new Set(names) }
}

/** `data` without the hidden fields. */
export function withoutHidden(guard: FieldGuard, data: Data): Data {
  if (!guard.hidden.size) return data
  return Object.fromEntries(Object.entries(data).filter(([name]) => !guard.hidden.has(name)))
}

/** An entry or a version as the actor may see it: its data, and each language's text, without the hidden fields. */
export function shown<T extends { data: Data, translations?: Translations }>(guard: FieldGuard, item: T): T {
  if (!guard.hidden.size) return item
  return {
    ...item,
    data: withoutHidden(guard, item.data),
    ...(item.translations ? { translations: Object.fromEntries(Object.entries(item.translations).map(([code, text]) => [code, withoutHidden(guard, text)])) } : {})
  }
}

/**
 * The collection as the actor may see it, for what a list filters, sorts and searches on: without the hidden fields
 * (a `where`, `sort` or search on one is then refused or finds nothing, as on a field that does not exist).
 */
export function visibleModel(guard: FieldGuard, model: Model): Model {
  if (!guard.hidden.size) return model
  return {
    ...model,
    fields: model.fields.filter(field => !guard.hidden.has(field.name)),
    titleField: model.titleField && guard.hidden.has(model.titleField) ? null : model.titleField
  }
}

/**
 * `sent` (data or a language's text as the request gave it) with each locked field it leaves out as `kept` holds it, so
 * that what is validated and written is what is stored.
 */
export function fillLocked(guard: FieldGuard, sent: unknown, kept: Data): unknown {
  if (!guard.locked.size || !sent || typeof sent !== 'object' || Array.isArray(sent)) return sent
  const filled: Record<string, unknown> = { ...sent }
  for (const name of guard.locked) if (!(name in filled) && name in kept) filled[name] = kept[name]
  return filled
}

/**
 * VALIDATION for each locked field `sent` names that the actor may not change: a hidden field whatever its value
 * (answering by its value would tell what it holds), a read-only one whose value (`data`, validated) is not what `kept`
 * holds. Then `data` with every locked field as `kept` holds it.
 */
export function keepLocked(guard: FieldGuard, sent: unknown, data: Data, kept: Data): Data {
  if (!guard.locked.size) return data
  const given = sent && typeof sent === 'object' ? sent as Record<string, unknown> : {}
  const issues: ValidationIssue[] = []
  for (const name of guard.locked) {
    if (!(name in given)) continue
    if (guard.hidden.has(name)) issues.push({ path: `data.${name}`, message: 'Your role may not see or change this field', key: 'entries.errors.fieldHidden' })
    else if (stableJson(data[name]) !== stableJson(kept[name])) issues.push({ path: `data.${name}`, message: 'Your role may read this field, not change it', key: 'entries.errors.fieldReadOnly' })
  }
  if (issues.length) throw validation(INVALID_INPUT, 'Invalid input', issues)
  return keptAs(guard, data, kept)
}

/** `data` with every locked field as `kept` holds it (left out where `kept` has none). */
export function keptAs(guard: FieldGuard, data: Data, kept: Data): Data {
  if (!guard.locked.size) return data
  const result: Data = Object.fromEntries(Object.entries(data).filter(([name]) => !guard.locked.has(name)))
  for (const name of guard.locked) if (name in kept) result[name] = kept[name]
  return result
}

/** Every language's text of `translations` with the locked fields as `kept` holds them, for a restore. */
export function keptTranslations(guard: FieldGuard, translations: Translations, kept: Translations): Translations {
  if (!guard.locked.size) return translations
  const result: Translations = {}
  for (const code of new Set([...Object.keys(translations), ...Object.keys(kept)])) {
    const text = keptAs(guard, translations[code] ?? {}, kept[code] ?? {})
    if (Object.keys(text).length) result[code] = text
  }
  return result
}
