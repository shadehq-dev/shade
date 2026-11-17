import {
  capabilitiesBeyond,
  capabilityNames,
  derivedCapabilities,
  missingCapabilityMessages,
  resolveCapabilities,
  type ResolvedCapabilities
} from '../../../kernel/plugins/capabilities/index.ts'
import type { PluginRoute, PluginSchedule, ShadePlugin } from '../../../kernel/plugins/define.ts'
import type { SandboxPackageFile, SandboxSchedule } from '../shared/untrusted.ts'

/*
 * A sandbox package's capabilities (decision 0008; plugin platform design §3.8): its declaration resolved, with the
 * lines its own parts give (routes, admin pages). What the install checks against untrusted trust, what the consent
 * shows and what the bridge checks each call against.
 */

/** What a sandbox package carries that its capabilities are read from: the stored manifest is the file without its code. */
export type SandboxManifest = Pick<SandboxPackageFile, 'name' | 'version' | 'description' | 'capabilities' | 'routes' | 'adminPages'> & Partial<Pick<SandboxPackageFile, 'on' | 'schedules'>>

/**
 * A sandbox package's schedule as a plugin's (decision 0008 point 11): its interval in milliseconds, or its cron
 * expression and time zone, with the work.
 */
export function pluginScheduleOf(schedule: SandboxSchedule, run: PluginSchedule['run']): PluginSchedule {
  if ('intervalMinutes' in schedule) return { name: schedule.name, intervalMs: schedule.intervalMinutes * 60_000, run }
  return { name: schedule.name, cron: schedule.cron, ...(schedule.timeZone ? { timeZone: schedule.timeZone } : {}), run }
}

/**
 * The manifest as a plugin, as far as lines go: its routes, with their cache (part of their `http` lines), the
 * events it hears (the `subscribe` lines, "hears <event>") and its schedules (the `schedule` lines, as a trusted
 * plugin's: `refresh (every 3600 s)`).
 */
function linePlugin(manifest: SandboxManifest): ShadePlugin {
  const handler: PluginRoute['handler'] = async () => null
  const on = manifest.on ?? []
  const schedules = manifest.schedules ?? []
  return {
    ...(schedules.length ? { schedules: schedules.map(schedule => pluginScheduleOf(schedule, async () => {})) } : {}),
    ...(on.length ? { on: Object.fromEntries(on.map(event => [event, async () => {}])) } : {}),
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    ...(manifest.routes.length ? { server: { routes: manifest.routes.map(route => ({ method: route.method, path: route.path, auth: route.auth, ...(route.cache ? { cache: route.cache } : {}), handler })) } } : {})
  }
}

/** The lines a sandbox package's own parts give its untrusted-only entries: admin pages by title. */
function sandboxLines(manifest: SandboxManifest): Partial<Record<'adminPages', string[]>> {
  return manifest.adminPages.length ? { adminPages: manifest.adminPages.map(page => page.title.en).sort() } : {}
}

/** A sandbox package's capabilities, resolved. Throws an Error naming every problem of a declaration this SHADE cannot read. */
export function sandboxCapabilitiesOf(manifest: SandboxManifest): ResolvedCapabilities {
  const resolved = resolveCapabilities(linePlugin(manifest), manifest.capabilities)
  const lines = sandboxLines(manifest)
  if (resolved.adminPages) resolved.adminPages = { ...resolved.adminPages, lines: lines.adminPages ?? [] }
  return resolved
}

/** What a sandbox package's own parts need: its routes (`http`), events, schedules and admin pages. */
export function sandboxDerivedCapabilities(manifest: SandboxManifest): ResolvedCapabilities {
  const derived = derivedCapabilities(linePlugin(manifest))
  for (const [name, lines] of Object.entries(sandboxLines(manifest)) as ['adminPages', string[]][]) derived[name] = { need: 'required', params: {}, lines }
  const ordered: ResolvedCapabilities = {}
  for (const name of capabilityNames()) if (derived[name]) ordered[name] = derived[name]
  return ordered
}

/**
 * What a sandbox package's parts need that its declaration leaves out, a sentence each ("its manifest needs the http
 * capability for GET /forecast (public): add capabilities.http").
 */
export function undeclaredSandboxCapabilities(manifest: SandboxManifest, resolved: ResolvedCapabilities): string[] {
  return missingCapabilityMessages(capabilitiesBeyond(sandboxDerivedCapabilities(manifest), resolved))
}
