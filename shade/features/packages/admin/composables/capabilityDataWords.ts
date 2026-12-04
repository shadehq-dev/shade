import type { ModuleCapabilityView } from '../../shared/capabilities.ts'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** What a capability keeps, in words (decision 0017); null for one that stores no data. */
export function capabilityDataWords(t: Translate, capability: { data: ModuleCapabilityView['data'] }): string | null {
  const { data } = capability
  if (!data) return null
  const personal = t(`packages.capabilities.personal.${data.personal}`)
  const kept = data.retention ? `${personal}, ${t('packages.capabilities.retention', { kind: data.retention })}` : personal
  return t('packages.capabilities.keepsData', { purpose: data.purpose, personal: kept })
}
