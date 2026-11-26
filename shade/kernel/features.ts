import type { FeatureManifest } from './feature.ts'
import { notFound, serviceUnavailable } from './errors.ts'

/*
 * Which core features are on (decision 0003, point 20.5). Every feature stays loaded; this switch decides which of the
 * optional ones (`optional: true` in their `feature.ts`) are reachable. Off means: its routes answer NOT_FOUND, its
 * admin screens are hidden, its schedules and queues do not run, its listeners of core events skip, and a plugin that
 * calls into it (`requireCapability`) is refused with NOT_FOUND. Its tables and rows stay.
 *
 * A feature that keeps failing is paused (point 6): the worker's health round stores it, every container follows it as
 * it follows the switch, and it differs from off in two ways only: its routes (and a plugin's call into it) answer
 * UNAVAILABLE (503, try again later) instead of NOT_FOUND, and its admin screens stay, so an admin can resume it. Its
 * background work stops the same way, so every gate that asks `isFeatureOn` covers both.
 *
 * Browser-safe (no imports of other parts): the server sets it from the `feature_switches` table
 * (`features/settings/server/features.ts`), the admin from `/api/plugins/catalog/switches`. Until it is set, nothing is
 * off (tests, scripts).
 */

/** `off`: an admin switched it off. `paused`: SHADE paused it after repeated failures; an admin resumes it. */
export type FeatureState = 'on' | 'off' | 'paused'

let manifests = new Map<string, FeatureManifest>()
let off = new Set<string>()
let paused = new Set<string>()

/** Makes the features known by name (the folder's, `webhooks`), from their `feature.ts` files (`shade/exports/features.ts`). */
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

/** Sets the features that are off and those that are paused. No names resets it: nothing is off (as tests do between runs). */
export function setFeatureSwitch(offNames: Iterable<string>, pausedNames: Iterable<string> = []): void {
  off = new Set(offNames)
  paused = new Set(pausedNames)
}

/** The features that are off, sorted. */
export function offFeatures(): string[] {
  return [...off].sort()
}

/** The features that are paused, sorted (never one that is off too). */
export function pausedFeatures(): string[] {
  return [...paused].filter(name => !off.has(name)).sort()
}

/** `off` before `paused`: a feature an admin switched off is off, whatever else is stored for it. */
export function featureState(name: string): FeatureState {
  return off.has(name) ? 'off' : paused.has(name) ? 'paused' : 'on'
}

/**
 * True only while the feature is on: background work (schedules, queued jobs, listeners of core events, realtime updates)
 * stops for one that is off or paused. A name nothing switched off or paused (or that is not optional) is on.
 */
export function isFeatureOn(name: string): boolean {
  return featureState(name) === 'on'
}

/**
 * Refuses what belongs to a feature that is not on: a route, a plugin's call into it. NOT_FOUND while it is off,
 * UNAVAILABLE (503, try again later) while it is paused.
 */
export function assertFeatureOn(name: string): void {
  const state = featureState(name)
  if (state === 'paused') throw serviceUnavailable({ key: 'settings.errors.featurePaused', params: { feature: name } }, `The ${name} feature is paused after repeated failures; try again later`)
  if (state === 'off') throw notFound({ key: 'settings.errors.featureOff', params: { feature: name } }, `The ${name} feature is switched off`)
}
