import type { PluginCapabilityView } from '../../shared/capabilities.ts'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** What a capability keeps, in words (decision 0017); null for one that stores no data. */
export function capabilityDataWords(t: Translate, capability: { data: PluginCapabilityView['data'] }): string | null {
  const { data } = capability
  if (!data) return null
  const personal = t(`pluginManager.capabilities.personal.${data.personal}`)
  const kept = data.retention ? `${personal}, ${t('pluginManager.capabilities.retention', { kind: data.retention })}` : personal
  return t('pluginManager.capabilities.keepsData', { purpose: data.purpose, personal: kept })
}
