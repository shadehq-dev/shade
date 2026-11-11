import type { FeatureManifest } from './feature.ts'
import { notFound } from './errors.ts'

/*
 * Which core features are on (decision 0032, point 5). Every feature stays loaded; this switch decides which of the
 * optional ones (`optional: true` in their `feature.ts`) are reachable. Off means: its routes answer NOT_FOUND, its
 * admin screens are hidden, its schedules and queues do not run, its listeners of core events skip, and a plugin that
 * calls into it (`requireCapability`) is refused with NOT_FOUND. Its tables and rows stay.
 *
 * Browser-safe (no imports of other parts): the server sets it from the `feature_switches` table
 * (`features/settings/server/features.ts`), the admin from `/api/plugins/catalog/switches`. Until it is set, nothing is
 * off (tests, scripts).
 */

let manifests = new Map<string, FeatureManifest>()
let off = new Set<string>()

/** Makes the features known by name (the folder's, `forms`), from their `feature.ts` files (`shade/exports/features.ts`). */
export function registerFeatures(features: Readonly<Record<string, FeatureManifest>>): void {
  manifests = new Map(Object.entries(features))
}

/** Every feature, by name. */
export function knownFeatures(): string[] {
  return [...manifests.keys()]
}

/** The features that can be switched off, by name. */
export function optionalFeatures(): string[] {
  return [...manifests].filter(([, manifest]) => manifest.optional).map(([name]) => name)
}

/** Whether the feature is known and can be switched off. */
export function isOptionalFeature(name: string): boolean {
  return manifests.get(name)?.optional === true
}

/** Sets the features that are off. No names resets it: nothing is off (as tests do between runs). */
export function setFeatureSwitch(offNames: Iterable<string>): void {
  off = new Set(offNames)
}

/** The features that are off, sorted. */
export function offFeatures(): string[] {
  return [...off].sort()
}

/** False for a feature that is switched off. A name nothing switched off (or that is not optional) is on. */
export function isFeatureOn(name: string): boolean {
  return !off.has(name)
}

/** Refuses (NOT_FOUND) what belongs to a feature that is off: a route, a plugin's call into it. */
export function assertFeatureOn(name: string): void {
  if (!isFeatureOn(name)) throw notFound({ key: 'settings.errors.featureOff', params: { feature: name } }, `The ${name} feature is switched off`)
}
