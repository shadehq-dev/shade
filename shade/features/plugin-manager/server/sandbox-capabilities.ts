import {
  capabilitiesBeyond,
  capabilityNames,
  derivedCapabilities,
  missingCapabilityMessages,
  resolveCapabilities,
  type ResolvedCapabilities
} from '../../../kernel/plugins/capabilities/index.ts'
import type { PluginRoute, ShadePlugin } from '../../../kernel/plugins/define.ts'
import type { SandboxPackageFile } from '../shared/untrusted.ts'

/*
 * A sandbox package's capabilities (decision 0008; plugin platform design §3.8): its declaration resolved, with the
 * lines its own parts give (routes, admin pages). What the install checks against untrusted trust, what the consent
 * shows and what the bridge checks each call against.
 */

/** What a sandbox package carries that its capabilities are read from: the stored manifest is the file without its code. */
export type SandboxManifest = Pick<SandboxPackageFile, 'name' | 'version' | 'description' | 'capabilities' | 'routes' | 'adminPages'> & Partial<Pick<SandboxPackageFile, 'on'>>

/**
 * The manifest as a plugin, as far as lines go: its routes, with their cache (part of their `http` lines), and the
 * events it hears (the `subscribe` lines, "hears <event>").
 */
function linePlugin(manifest: SandboxManifest): ShadePlugin {
  const handler: PluginRoute['handler'] = async () => null
  const on = manifest.on ?? []
  return {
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

/** What a sandbox package's own parts need: its routes (`http`) and admin pages. */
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
