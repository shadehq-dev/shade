import type { ValidationIssue } from '../../../../kernel/common.ts'
import { forModule, installedModuleDb, type ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { isInstalledModuleOn } from '../../../../kernel/modules/switch.ts'
import { ValueChanges } from '../shared/diff.ts'

/*
 * The checks of json fields (decision 0008): a module registers each in its manifest's `fieldChecks`, and a json field
 * names one (`check: '<module>:<name>'`). Every write of an entry runs the check of each json field it holds (create,
 * save and restore, and the version a publish puts live; `validate.ts`), and stores the value the check gives back.
 * Deny by default: a field whose check no installed module registers, or whose module is switched off, can't be saved.
 */

/** Where a json field's check runs: the entry, the field and why. */
export interface FieldCheckContext {
  /** The caller's context, made for the module that registered the check (`forModule`). */
  ctx: ServiceContext
  /** Where to read: the save's database, or the publish's transaction, scoped to the module that registered the check. */
  db: DbOrTx
  /** The collection's slug. */
  collection: string
  /** The entry's id; null for a new one. */
  entryId: string | null
  /**
   * The entry's data as it is being written, after the collection's schema: what the value depends on among the
   * entry's other fields (an item template's collection, decision 0012). Read only; its json fields are as they
   * arrived, not yet checked.
   */
  data: Readonly<Record<string, unknown>>
  /** The field's place in the request, `data.content` or `data.sections.0.body`: issues are put under it. */
  path: string
  /** `draft` (a save of a collection with drafts) or `publish` (what goes live: a publish, or a save of a collection without drafts). */
  mode: 'draft' | 'publish'
  /**
   * `save`: someone's change (a create, save or restore); `publish`: a version saved before goes live, checked again
   * against what may have changed since (what its value refers to).
   */
  stage: 'save' | 'publish'
}

/** What a check gives back: the value to store (normalised) and what is wrong with it. Any issue refuses the save. */
export interface FieldCheckResult {
  value: unknown
  /** `path` within the value (`sections.0.title`; empty for the value itself), with the message and its key. */
  issues: ValidationIssue[]
}

/**
 * A module's check of a json field's value (manifest `fieldChecks`): `check` gets the value as it arrives (the check's
 * own `empty()` when there is none), where it runs, and `stored`, which reads the field's value as it is stored now
 * (undefined for a new entry, and when publishing). `empty` gives a field's value when it holds nothing. `changes`,
 * when there is one, says what changed between two stored values of the field, for a person (the version history
 * and AI changes): plain data core shows as it is (`ValueChanges`), with the value's words in `locale` where it
 * has them. Without it the field is compared as a whole.
 */
export interface FieldCheck {
  check: (value: unknown, context: FieldCheckContext, stored: () => Promise<unknown>) => FieldCheckResult | Promise<FieldCheckResult>
  empty: () => unknown
  changes?: (before: unknown, after: unknown, context: { locale?: string }) => ValueChanges
}

/** A module's field checks, by name. */
export type FieldChecks = Record<string, FieldCheck>

const checks = new Map<string, { check: FieldCheck, plugin: string }>()

/** Registers `plugin`'s check `name`, as `<module>:<name>`. */
export function registerFieldCheck(plugin: string, name: string, check: FieldCheck): void {
  checks.set(`${plugin}:${name}`, { check, plugin })
}

/** Forgets the checks named (the module loader's reset). */
export function unregisterFieldChecks(names: Iterable<string>): void {
  for (const name of names) checks.delete(name)
}

/** Whether a check of that name is registered. */
export function hasFieldCheck(name: string): boolean {
  return checks.has(name)
}

/**
 * Runs the check `name` on `value` (null or undefined: the check's empty value): the value to store, or the issues
 * that refuse it, under `context.path`. An unknown check, one of a module that is off, and an answer that isn't one
 * refuse it too.
 */
export async function runFieldCheck(name: string, value: unknown, context: FieldCheckContext, stored: () => Promise<unknown>): Promise<{ ok: true, value: unknown } | { ok: false, issues: ValidationIssue[] }> {
  const at = context.path
  const found = checks.get(name)
  if (!found) return { ok: false, issues: [{ path: at, message: `No plugin checks this field (${name}): it can't be saved until the plugin is installed`, key: 'entries.errors.fieldCheckMissing', params: { check: name } }] }
  const { check, plugin } = found
  if (!isInstalledModuleOn(plugin)) return { ok: false, issues: [{ path: at, message: `The ${plugin} plugin checks this field and is switched off: switch it on to save`, key: 'entries.errors.fieldCheckOff', params: { plugin } }] }
  const result = await check.check(value ?? check.empty(), { ...context, db: installedModuleDb(context.db, plugin), ctx: forModule(context.ctx, plugin) }, stored)
  if (!result || typeof result !== 'object' || !Array.isArray(result.issues) || result.value === undefined) {
    return { ok: false, issues: [{ path: at, message: `The ${plugin} plugin gave no answer when it checked this field`, key: 'entries.errors.fieldCheckAnswer', params: { plugin } }] }
  }
  if (result.issues.length) return { ok: false, issues: result.issues.map(issue => ({ ...issue, path: issue.path ? `${at}.${issue.path}` : at })) }
  return { ok: true, value: result.value }
}

/**
 * What changed from `before` to `after` in a json field checked by `name`, as its module describes it (`changes`; a
 * missing value is the check's `empty()`); null when nobody describes it (the check is gone, its module is off, or it
 * has no `changes`), so the field is compared as a whole. An answer that isn't `ValueChanges` fails loudly.
 */
export function describeValueChanges(name: string, before: unknown, after: unknown, locale: string | undefined): ValueChanges | null {
  const found = checks.get(name)
  if (!found?.check.changes || !isInstalledModuleOn(found.plugin)) return null
  const { check, plugin } = found
  const answer = ValueChanges.safeParse(found.check.changes(before ?? check.empty(), after ?? check.empty(), locale ? { locale } : {}))
  if (!answer.success) throw new Error(`The ${plugin} plugin's field check ${name} described its changes in a shape that isn't { changes, more, note? }`)
  return answer.data
}
