import * as z from 'zod'
import { BaseUpdatedAt } from '../../../kernel/common.ts'
import type { FieldDescriptor } from '../../../modules/content/entries/shared/index.ts'
import { RedirectTarget } from '../../../modules/content/paths/shared/index.ts'
import type { ModuleTrustView } from './trust.ts'
import type { UntrustedModuleInfo } from './untrusted.ts'

/** A module of the catalog as the Modules page sees it (decision 0011). */
export interface InstalledModuleInfo {
  name: string
  version: string
  description: string
  enabled: boolean
  /** Its tables or collections hold rows: kept while it is off, deleted by an uninstall. */
  holdsData: boolean
  /** Required settings are empty, or a service it needs is not set up: it cannot be switched on yet. */
  needsSetup: boolean
  /** Provider settings it needs that are not set up yet (`email`, `accounts`). */
  missingCapabilities: string[]
  /** Modules this one needs. */
  requires: string[]
  /** Modules that are on and need this one (it cannot be switched off before them). */
  requiredBy: string[]
  /**
   * Every installed module that builds on this one, on or off (decision 0012): uninstalling this one deletes the
   * entries of its collections they use, so the uninstall says so.
   */
  builtOnBy: string[]
  settings: {
    fields: readonly FieldDescriptor[]
    /** Current values, except secrets. */
    values: Record<string, unknown>
    /** Secret setting name → whether it holds a value (the value itself never leaves the server). */
    secrets: Record<string, boolean>
    /** When its row was last saved (settings or switch), null before the first save: the form sends it back with its save. */
    updatedAt: string | null
  } | null
  /**
   * Whether it is trusted and how (decision 0011), as SHADE worked it out (`trustOf`): its badge on the Modules page.
   * Null where the caller doesn't know it (the answers of switching and settings; the list has it).
   */
  trust: ModuleTrustView | null
  /** Set for an untrusted module (decision 0011): what it may do. Removed with "Remove", not uninstalled. */
  untrusted: UntrustedModuleInfo | null
}

export const SetModuleEnabledInput = z.object({ enabled: z.boolean() })
export type SetModuleEnabledInput = z.infer<typeof SetModuleEnabledInput>

/**
 * New settings values. Secret settings: a string replaces the stored value, `null` clears it, leaving it out
 * keeps it. Other settings are replaced as a whole and checked against the module's fields. `baseUpdatedAt`: the
 * settings' `updatedAt` as the form loaded them; a save from a form someone else saved since is refused.
 */
export const UpdateModuleSettingsInput = z.object({ values: z.record(z.string(), z.unknown()), baseUpdatedAt: BaseUpdatedAt })
export type UpdateModuleSettingsInput = z.infer<typeof UpdateModuleSettingsInput>

/** What switching a module off affects (decision 0011, the impact report). */
export interface ModuleImpact {
  plugin: string
  enabled: boolean
  /** The module's collections and their entry counts (their item pages disappear). */
  items: { collection: string, label: string, count: number }[]
  /** Public item pages of its collections, every language counted: what `redirectItemsTo` would redirect. */
  itemPages: number
  /** Modules that are on and need this one. */
  requiredBy: string[]
  /** Rows per table of the module: kept while it is off. */
  data: { table: string, rows: number }[]
  /** The module's own checks: `block` stops the turn-off, `warn` is shown. */
  guards: { level: 'block' | 'warn', message: string }[]
  /** Something would be lost by an uninstall: the turn-off asks for the module's name. */
  holdsData: boolean
}

export const TurnOffModuleInput = z.object({
  /** Whether the admin downloaded an export first (recorded in the audit entry). */
  exported: z.boolean().optional(),
  /**
   * Where its item pages (products…) send visitors while it is off: a path of the site, e.g. `/` or `/winkel`, or a
   * full web address; checked and normalised like any redirect target. Temporary redirects (302), removed when the
   * module is switched on again. Left out: no redirects.
   */
  redirectItemsTo: RedirectTarget.optional()
})
export type TurnOffModuleInput = z.infer<typeof TurnOffModuleInput>

export const UninstallModuleInput = z.object({ confirm: z.string().max(100) })
export type UninstallModuleInput = z.infer<typeof UninstallModuleInput>

/** A backup made by an uninstall. */
export interface ModuleBackupSummary {
  id: string
  plugin: string
  version: string
  rows: number
  createdAt: string
}
