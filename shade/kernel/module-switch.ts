import type { ModuleManifest } from './module.ts'
import { notFound, serviceUnavailable } from './errors.ts'

/*
 * Which core modules are on (decision 0003, point 20.5; decision 0019, point 3). Every module stays loaded; this switch
 * decides which of the switchable ones (`switch: true` in their manifest in `shade/exports/modules.ts`, never one that is
 * `always` on) are reachable. Off means: its routes answer NOT_FOUND, its admin screens are hidden, its schedules and
 * queues do not run, its listeners of core events skip, and a module that calls into it (`requireCapability`) is refused
 * with NOT_FOUND. Its tables and rows stay.
 *
 * A module that keeps failing is paused (point 6): the worker's health round stores it, every container follows it as
 * it follows the switch, and it differs from off in two ways only: its routes (and a module's call into it) answer
 * UNAVAILABLE (503, try again later) instead of NOT_FOUND, and its admin screens stay, so an admin can resume it. Its
 * background work stops the same way, so every gate that asks `isModuleOn` covers both.
 *
 * Browser-safe (no imports of other parts): the server sets it from the `module_switches` table
 * (`kernel/modules/module-switches.ts`), the admin from `/api/packages/catalog/switches`. Until it is set, nothing is
 * off (tests, scripts).
 */

/** `off`: an admin switched it off. `paused`: SHADE paused it after repeated failures; an admin resumes it. */
export type ModuleState = 'on' | 'off' | 'paused'

/** Why a module is failing, as the fault boundary measured it (decision 0003, point 20.6); the admin shows each in its own words. */
export type ModuleProblem
  = | { kind: 'schedule', schedule: string }
    | { kind: 'errors', count: number }
    | { kind: 'jobs', count: number }

/** One module's health (decision 0003, point 20.6), from `GET /api/modules/health`: measured as a module's is, from its parts' schedules, queued jobs and errors. */
export interface ModuleHealth {
  module: string
  /** Only a module with a switch is paused; one without is reported. */
  optional: boolean
  /** `paused` after repeated failures, until an admin resumes it (Settings, Modules); `off` when an admin switched it off. */
  state: ModuleState
  /** False while it is paused, or on with a problem. A module that is off is not measured as failing. */
  healthy: boolean
  /** What is failing now (counted from the last resume); for a paused module, what it was paused for is in `pausedReason`. */
  problems: ModuleProblem[]
  measured: {
    /** Its parts' schedules, with how their last run on any worker ended; `null` before one ran (or Redis forgot it). */
    schedules: { schedule: string, lastRun: { ok: boolean, waited?: true, at: string } | null }[]
    /** Errors SHADE recorded for its parts' schedules and jobs in this hour and the hour before. */
    errors: number
    /** Its parts' queued jobs that gave up after all their tries in the last 7 days. */
    failedJobs: number
  }
  pausedAt: string | null
  pausedReason: ModuleProblem[]
}

let manifests = new Map<string, ModuleManifest>()
let off = new Set<string>()
let paused = new Set<string>()

/** Makes the modules known by name (`webhooks`, `content`), from the list in `shade/exports/modules.ts`. */
export function registerModules(modules: readonly ModuleManifest[]): void {
  manifests = new Map(modules.map(module => [module.name, module]))
}

/** Every module, by name. */
export function knownModules(): string[] {
  return [...manifests.keys()]
}

/** Every part of every module, by folder name. */
export function knownParts(): string[] {
  return [...manifests.values()].flatMap(module => module.parts)
}

/** The modules that can be switched off, by name. */
export function switchableModules(): string[] {
  return [...manifests].filter(([, module]) => !module.always && module.switch).map(([name]) => name)
}

/** Whether the module is known and can be switched off. */
export function isSwitchableModule(name: string): boolean {
  const module = manifests.get(name)
  return !!module && !module.always && module.switch === true
}

/** Sets the modules that are off and those that are paused. No names resets it: nothing is off (as tests do between runs). */
export function setModuleSwitch(offNames: Iterable<string>, pausedNames: Iterable<string> = []): void {
  off = new Set(offNames)
  paused = new Set(pausedNames)
}

/** The modules that are off, sorted. */
export function offModules(): string[] {
  return [...off].sort()
}

/** The modules that are paused, sorted (never one that is off too). */
export function pausedModules(): string[] {
  return [...paused].filter(name => !off.has(name)).sort()
}

/** `off` before `paused`: a module an admin switched off is off, whatever else is stored for it. */
export function moduleState(name: string): ModuleState {
  return off.has(name) ? 'off' : paused.has(name) ? 'paused' : 'on'
}

/**
 * True only while the module is on: background work (schedules, queued jobs, listeners of core events, realtime updates)
 * stops for one that is off or paused. A name nothing switched off or paused (or that cannot be switched off) is on.
 */
export function isModuleOn(name: string): boolean {
  return moduleState(name) === 'on'
}

/**
 * Refuses what belongs to a module that is not on: a route, a module's call into it. NOT_FOUND while it is off,
 * UNAVAILABLE (503, try again later) while it is paused.
 */
export function assertModuleOn(name: string): void {
  const state = moduleState(name)
  if (state === 'paused') throw serviceUnavailable({ key: 'settings.errors.modulePaused', params: { module: name } }, `The ${name} module is paused after repeated failures; try again later`)
  if (state === 'off') throw notFound({ key: 'settings.errors.moduleOff', params: { module: name } }, `The ${name} module is switched off`)
}

/** The module a part belongs to, by the part's folder name (`presence` is a part of `content`); nothing for a name that is no part. */
export function moduleOfPart(part: string): string | undefined {
  for (const module of manifests.values()) if (module.parts.includes(part)) return module.name
  return undefined
}

/** `isModuleOn` for the part a schedule, queue, listener or capability names: on while its module is on. A name that is no part is on. */
export function isPartOn(part: string): boolean {
  const module = moduleOfPart(part)
  return module === undefined || isModuleOn(module)
}

/** `assertModuleOn` for the part a capability names. */
export function assertPartOn(part: string): void {
  const module = moduleOfPart(part)
  if (module !== undefined) assertModuleOn(module)
}
