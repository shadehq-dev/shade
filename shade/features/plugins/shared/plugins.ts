import * as z from 'zod'
import type { FieldDescriptor } from '../../entries/shared/fields'

/** A plugin of the catalog as the Plugins page sees it (decision 0011). */
export interface PluginInfo {
  name: string
  version: string
  description: string
  enabled: boolean
  /** Required settings are empty: the plugin cannot be switched on yet. */
  needsSetup: boolean
  /** Plugins this one needs. */
  requires: string[]
  /** Plugins that are on and need this one (it cannot be switched off before them). */
  requiredBy: string[]
  settings: {
    fields: FieldDescriptor[]
    /** Current values, except secrets. */
    values: Record<string, unknown>
    /** Secret setting name → whether it holds a value (the value itself never leaves the server). */
    secrets: Record<string, boolean>
  } | null
}

export const SetPluginEnabledInput = z.object({ enabled: z.boolean() })
export type SetPluginEnabledInput = z.infer<typeof SetPluginEnabledInput>

/**
 * New settings values. Secret settings: a string replaces the stored value, `null` clears it, leaving it out
 * keeps it. Other settings are replaced as a whole and checked against the plugin's fields.
 */
export const UpdatePluginSettingsInput = z.object({ values: z.record(z.string(), z.unknown()) })
export type UpdatePluginSettingsInput = z.infer<typeof UpdatePluginSettingsInput>
