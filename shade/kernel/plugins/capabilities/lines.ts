import { routeAuthKind, routeAccountAbility, type ShadePlugin } from '../define.ts'
import { manifestParts } from '../manifest-parts.ts'
import { isPlainObject, sharedAccountRolesOf } from '../account-roles.ts'
import { teamRoleLines } from '../team-roles.ts'
import { capabilityNames } from './registry.ts'
import type { CapabilityName, ResolvedCapabilities } from './types.ts'

/**
 * A route as an `http` line: `GET /hello (public)`, `GET /mine (user)`, `GET /tasks (user: tasks.read)`,
 * `POST /notes (session)` or `GET /export (token)`. A public route's cache is part of its line (decision 0010 point
 * 22): `GET /card.svg (public, cached 300 s)` or `GET /card.svg (public, cached 300 s, stale 60 s)`, so a changed cache
 * is a new line and asks again.
 */
export function routeLine(route: { method: string, path: string, auth?: unknown, cache?: unknown }): string {
  const kind = routeAuthKind(route as never)
  if (kind === 'account') {
    const ability = routeAccountAbility(route as never)
    return `${route.method} ${route.path} (account${ability ? `: ${ability}` : ''})`
  }
  return `${route.method} ${route.path} (${kind}${cacheWords(route.cache)})`
}

/** A route's cache in a line's words: `, cached 300 s, stale 60 s`; nothing without one. */
function cacheWords(cache: unknown): string {
  if (!isPlainObject(cache) || typeof cache.maxAgeSeconds !== 'number') return ''
  const stale = typeof cache.staleWhileRevalidateSeconds === 'number' ? `, stale ${cache.staleWhileRevalidateSeconds} s` : ''
  return `, cached ${cache.maxAgeSeconds} s${stale}`
}

/** A user route as a `accounts` line: `route GET /tasks (tasks.read)`. */
function accountRouteLine(route: { method: string, path: string, auth?: unknown }): string {
  const ability = routeAccountAbility(route as never)
  return `route ${route.method} ${route.path}${ability ? ` (${ability})` : ''}`
}

/**
 * A schedule as a `schedule` line: its name and when it runs, as the manifest declares it: `tidy (every 60 s)`,
 * `report (cron 0 3 * * * in Europe/Amsterdam)` or, without a time zone, `report (cron 0 3 * * * in the site's time
 * zone)`. A changed interval, expression or time zone is a new line, so an update asks again.
 */
export function scheduleLine(schedule: { name: string, intervalMs?: number | undefined, cron?: string | undefined, timeZone?: string | undefined }): string {
  if (schedule.cron !== undefined) {
    return `${schedule.name} (cron ${schedule.cron.trim().split(/\s+/).join(' ')} in ${schedule.timeZone ?? 'the site\'s time zone'})`
  }
  const intervalMs = schedule.intervalMs ?? 0
  const every = intervalMs % 1000 === 0 ? `${intervalMs / 1000} s` : `${intervalMs} ms`
  return `${schedule.name} (every ${every})`
}

/** The same lines, sorted and once each. */
export const normalLines = (lines: readonly string[]): string[] => [...new Set(lines)].sort()

/** A value with its lists of texts sorted and its keys in order, so two equal declarations compare equal. */
export function normalValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value.map(normalValue)
    return items.every(item => typeof item === 'string') ? normalLines(items as string[]) : items
  }
  if (isPlainObject(value)) return Object.fromEntries(Object.keys(value).sort().map(key => [key, normalValue(value[key])]))
  return value
}

/**
 * The lines the manifest's own parts need, by capability (decision 0008): its routes (`http`, and `accounts` for user
 * routes), schedules, allowed sources, shared collections and shared user roles (the core parts), and what each
 * feature part adds (`ManifestPart.capabilityLines`: personal data, user roles and tables, read models, rebuilds,
 * payments, admin places). A feature part may name a capability with no lines: it is needed all the same
 * (a payments handler).
 */
function derivedLines(plugin: ShadePlugin): Partial<Record<CapabilityName, string[]>> {
  const routes = plugin.server?.routes ?? []
  const found: Partial<Record<CapabilityName, string[]>> = {}
  const add = (name: CapabilityName, lines: readonly string[], always = false) => {
    if (!lines.length && !always) return
    found[name] = [...(found[name] ?? []), ...lines]
  }
  add('http', routes.map(routeLine))
  add('accounts', routes.filter(route => routeAuthKind(route) === 'account').map(accountRouteLine))
  add('realtime', routes.filter(route => route.realtime !== undefined).map(route => `${route.method} ${route.path}`))
  add('accounts', sharedAccountRolesOf(plugin).map(role => `shared role ${role}`))
  add('schedule', (plugin.schedules ?? []).map(scheduleLine))
  add('process', (plugin.processes ?? []).map(process => process.name))
  add('allowedSources', (['site', 'admin'] as const).flatMap(side => Object.entries(plugin.allowedSources?.[side] ?? {})
    .flatMap(([kind, sources]) => (sources as readonly string[] | undefined ?? []).map(source => `${side} ${kind} ${source}`))))
  add('sharedCollections', [...(plugin.shares?.collections ?? [])])
  add('teamRoles', teamRoleLines(plugin.permissions))
  for (const part of manifestParts()) {
    for (const [name, lines] of Object.entries(part.capabilityLines?.(plugin) ?? {}) as [CapabilityName, string[] | undefined][]) {
      if (lines) add(name, lines, true)
    }
  }
  return found
}

/** What the manifest's parts need, as capabilities with their lines (each required), for the build and start checks. */
export function derivedCapabilities(plugin: ShadePlugin): ResolvedCapabilities {
  const derived: ResolvedCapabilities = {}
  const found = derivedLines(plugin)
  for (const name of capabilityNames()) {
    const lines = found[name]
    if (lines) derived[name] = { need: 'required', params: {}, lines: normalLines(lines) }
  }
  return derived
}

/** The lines the manifest's parts give one capability: a definition's `lines` starts from them. */
export function derivedLinesOf(plugin: ShadePlugin, name: CapabilityName): string[] {
  return normalLines(derivedLines(plugin)[name] ?? [])
}

/**
 * A capability's lines: those the manifest's parts give `name` (`derivedLinesOf`), then its parameters' own. What
 * most definitions' `lines` is.
 */
export const linesWith = <P>(name: CapabilityName, own: (params: P) => string[] = () => []) =>
  (plugin: ShadePlugin, params: P): string[] => [...derivedLinesOf(plugin, name), ...own(params)]
