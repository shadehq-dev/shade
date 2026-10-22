import {
  capabilitiesBeyond,
  capabilitiesFromLegacyFile,
  CAPABILITY_NAMES,
  derivedCapabilities,
  missingCapabilityMessages,
  resolveCapabilities,
  type ResolvedCapabilities
} from '../../../kernel/plugins/capabilities'
import type { PluginRoute, ShadePlugin } from '../../../kernel/plugins/define'
import type { SandboxPackageFile } from '../shared/untrusted'

/*
 * A sandbox package's capabilities (decision 0008; plugin platform design §3.8): its declaration resolved, with the
 * lines its own parts give (routes, blocks, admin pages), or for a package built before, its list read as
 * capabilities (`capabilitiesFromLegacyFile`). What the install checks against untrusted trust, what the consent shows
 * and what the bridge checks each call against.
 */

/** What a sandbox package carries that its capabilities are read from: the stored manifest is the file without its code. */
export type SandboxManifest = Pick<SandboxPackageFile, 'name' | 'version' | 'description' | 'capabilities' | 'network' | 'routes' | 'blocks' | 'adminPages'>

/** The manifest as a plugin, as far as lines go: its routes, with their cache (part of their `http` lines). */
function linePlugin(manifest: SandboxManifest): ShadePlugin {
  const handler: PluginRoute['handler'] = async () => null
  return {
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    ...(manifest.routes.length ? { server: { routes: manifest.routes.map(route => ({ method: route.method, path: route.path, auth: route.auth, ...(route.cache ? { cache: route.cache } : {}), handler })) } } : {})
  }
}

/** The lines a sandbox package's own parts give its untrusted-only entries: blocks by label, admin pages by title. */
function sandboxLines(manifest: SandboxManifest): Partial<Record<'blocks' | 'adminPages', string[]>> {
  return {
    ...(manifest.blocks.length ? { blocks: manifest.blocks.map(block => block.label).sort() } : {}),
    ...(manifest.adminPages.length ? { adminPages: manifest.adminPages.map(page => page.title.en).sort() } : {})
  }
}

/** True for a sandbox package built before the declaration: its capabilities are a list. */
export const isLegacySandboxPackage = (manifest: Pick<SandboxPackageFile, 'capabilities'>): boolean => Array.isArray(manifest.capabilities)

/**
 * A sandbox package's capabilities, resolved. A package built before reads its list (`capabilitiesFromLegacyFile`: kv
 * always, `content:read` → content, `email:send` → email, `network:request` → network with its hosts, and its routes,
 * blocks and admin pages). Throws an Error naming every problem of a declaration this SHADE cannot read.
 */
export function sandboxCapabilitiesOf(manifest: SandboxManifest): ResolvedCapabilities {
  if (Array.isArray(manifest.capabilities)) {
    return capabilitiesFromLegacyFile({ capabilities: manifest.capabilities, network: manifest.network, routes: manifest.routes, blocks: manifest.blocks, adminPages: manifest.adminPages })
  }
  const resolved = resolveCapabilities(linePlugin(manifest), manifest.capabilities)
  const lines = sandboxLines(manifest)
  for (const name of ['blocks', 'adminPages'] as const) {
    const entry = resolved[name]
    if (entry) resolved[name] = { ...entry, lines: lines[name] ?? [] }
  }
  return resolved
}

/** What a sandbox package's own parts need: its routes (`http`), blocks and admin pages. */
export function sandboxDerivedCapabilities(manifest: SandboxManifest): ResolvedCapabilities {
  const derived = derivedCapabilities(linePlugin(manifest))
  for (const [name, lines] of Object.entries(sandboxLines(manifest)) as ['blocks' | 'adminPages', string[]][]) derived[name] = { need: 'required', params: {}, lines }
  const ordered: ResolvedCapabilities = {}
  for (const name of CAPABILITY_NAMES) if (derived[name]) ordered[name] = derived[name]
  return ordered
}

/**
 * What a sandbox package's parts need that its declaration leaves out, a sentence each ("its manifest needs the http
 * capability for GET /forecast (public): add capabilities.http"). Nothing for a package built before: its list covers
 * its parts by construction.
 */
export function undeclaredSandboxCapabilities(manifest: SandboxManifest, resolved: ResolvedCapabilities): string[] {
  if (isLegacySandboxPackage(manifest)) return []
  return missingCapabilityMessages(capabilitiesBeyond(sandboxDerivedCapabilities(manifest), resolved))
}
