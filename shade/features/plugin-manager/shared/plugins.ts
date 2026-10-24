import * as z from 'zod'
import type { FieldDescriptor } from '../../entries/shared'
import { RedirectTarget } from '../../paths/shared'
import type { PluginTrustView } from './trust'
import type { UntrustedPluginInfo } from './untrusted'

/** A plugin of the catalog as the Plugins page sees it (decision 0007). */
export interface PluginInfo {
  name: string
  version: string
  description: string
  enabled: boolean
  /** Its tables or collections hold rows: kept while it is off, deleted by an uninstall. */
  holdsData: boolean
  /** Required settings are empty, or a service it needs is not set up: it cannot be switched on yet. */
  needsSetup: boolean
  /** Capability settings it needs that are not set up yet (`email`, `user-accounts`). */
  missingCapabilities: string[]
  /** Plugins this one needs. */
  requires: string[]
  /** Plugins that are on and need this one (it cannot be switched off before them). */
  requiredBy: string[]
  /**
   * Every installed plugin that builds on this one, on or off (decision 0009): uninstalling this one deletes the
   * entries of its collections they use, so the uninstall says so.
   */
  builtOnBy: string[]
  settings: {
    fields: FieldDescriptor[]
    /** Current values, except secrets. */
    values: Record<string, unknown>
    /** Secret setting name → whether it holds a value (the value itself never leaves the server). */
    secrets: Record<string, boolean>
  } | null
  /**
   * Whether it is trusted and how (decision 0007), as SHADE worked it out (`trustOf`): its badge on the Plugins page.
   * Null where the caller doesn't know it (the answers of switching and settings; the list has it).
   */
  trust: PluginTrustView | null
  /** Set for an untrusted plugin (decision 0007): what it may do. Removed with "Remove", not uninstalled. */
  untrusted: UntrustedPluginInfo | null
}

export const SetPluginEnabledInput = z.object({ enabled: z.boolean() })
export type SetPluginEnabledInput = z.infer<typeof SetPluginEnabledInput>

/**
 * New settings values. Secret settings: a string replaces the stored value, `null` clears it, leaving it out
 * keeps it. Other settings are replaced as a whole and checked against the plugin's fields.
 */
export const UpdatePluginSettingsInput = z.object({ values: z.record(z.string(), z.unknown()) })
export type UpdatePluginSettingsInput = z.infer<typeof UpdatePluginSettingsInput>

/** What switching a plugin off affects (decision 0007, the impact report). */
export interface PluginImpact {
  plugin: string
  enabled: boolean
  /** Entries whose blocks use the plugin's block types. */
  blocks: { collection: string, id: string, title: string, in: ('latest' | 'published')[] }[]
  /** The plugin's collections and their entry counts (their item pages disappear). */
  items: { collection: string, label: string, count: number }[]
  /** Public item pages of its collections, every language counted: what `redirectItemsTo` would redirect. */
  itemPages: number
  /** Plugins that are on and need this one. */
  requiredBy: string[]
  /** Rows per table of the plugin: kept while it is off. */
  data: { table: string, rows: number }[]
  /** The plugin's own checks: `block` stops the turn-off, `warn` is shown. */
  guards: { level: 'block' | 'warn', message: string }[]
  /** Something would be lost by an uninstall: the turn-off asks for the plugin's name. */
  holdsData: boolean
}

export const TurnOffPluginInput = z.object({
  /** `hide`: blocks stay in pages, hidden while the plugin is off. `remove`: new versions without them. */
  blocks: z.enum(['hide', 'remove']).default('hide'),
  /** The plugin's name, typed by the admin; needed when it holds data. */
  confirm: z.string().max(100).optional(),
  /** Whether the admin downloaded an export first (recorded in the audit entry). */
  exported: z.boolean().optional(),
  /**
   * Where its item pages (products…) send visitors while it is off: a path of the site, e.g. `/` or `/winkel`, or a
   * full web address; checked and normalised like any redirect target. Temporary redirects (302), removed when the
   * plugin is switched on again. Left out: no redirects.
   */
  redirectItemsTo: RedirectTarget.optional()
})
export type TurnOffPluginInput = z.infer<typeof TurnOffPluginInput>

export const UninstallPluginInput = z.object({ confirm: z.string().max(100) })
export type UninstallPluginInput = z.infer<typeof UninstallPluginInput>

/** A backup made by an uninstall. */
export interface PluginBackupSummary {
  id: string
  plugin: string
  version: string
  rows: number
  createdAt: string
}
