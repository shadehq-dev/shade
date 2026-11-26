import type { PluginAdminPlaces } from './admin-parts.ts'
import type { CapabilityConsent } from './capabilities.ts'
import type { PluginChangelogEntry } from './changelog.ts'
import type { PluginPackageSummary } from './packages.ts'
import type { PluginConsent } from './untrusted.ts'

/*
 * One install screen for every way a plugin arrives (decision 0011 point 12; batch B4b of decision 0002 point 7): a
 * server package signed by a trusted key, one an admin approves, and a sandbox package. The API answers each with what
 * it knows (`PluginPackageSummary`, `PluginConsent`); the screen reads them as one `InstallConsent`, so every path shows
 * the same things in the same order: who vouches for it, its capabilities with a switch per optional one, what its
 * own actor may do, what it builds on and where it shows in the admin.
 */

/** How a plugin arrives, which decides who vouches for it and how the admin confirms. */
export type InstallPath = 'package' | 'approval' | 'sandbox'

/** Who vouches for it: a trusted key, the admin approving it, or nobody (a sandbox package, unsigned or by an unknown key). */
export interface InstallSigner {
  status: 'trusted' | 'approval' | 'unknown' | 'unsigned'
  /** The key that signed it, when it was signed. */
  key: string | null
}

/** What the install screen shows, for every path. */
export interface InstallConsent {
  path: InstallPath
  name: string
  version: string
  description: string
  author: string | null
  /** The version installed now; null for a new install. */
  previousVersion: string | null
  signer: InstallSigner
  /** The installed version was signed with a trusted key and this one is not (or by another key). */
  losesSignature: boolean
  /** It replaces the plugin loaded from its own folder in development. */
  replacesDevelopment: boolean
  /** Its capabilities as the declaration gives them: trust, each with its lines, a switch per optional one. */
  capabilities: CapabilityConsent
  /** The actions its own actor may perform (`uses`, decision 0011 point 14), and those new since the installed version. */
  uses: string[]
  newUses: string[]
  /** The plugins it builds on, and their shared collections its actor acts on (decision 0012). */
  requires: { name: string, range: string, installed: string }[]
  sharedUses: { plugin: string, collection: string, actions: string[] }[]
  /** Where it shows in the admin besides its pages (decision 0012), for information; and those new since. */
  adminPlaces: PluginAdminPlaces | null
  newAdminPlaces: PluginAdminPlaces
  /** What changed since the installed version, newest first; none for a new install or a package without a changelog. */
  changelog: PluginChangelogEntry[]
  /** Made for a later SHADE (batch UP2): the SHADE versions it waits for, staged until SHADE starts on one; else null. */
  staged: string | null
}

/** A server package's summary on the install screen: signed by a trusted key (`package`) or approved (`approval`). */
export function packageInstallConsent(summary: PluginPackageSummary, path: 'package' | 'approval'): InstallConsent {
  return {
    path,
    name: summary.name,
    version: summary.version,
    description: summary.description,
    author: null,
    previousVersion: summary.previousVersion,
    signer: path === 'approval' ? { status: 'approval', key: null } : { status: 'trusted', key: summary.signedBy },
    losesSignature: false,
    replacesDevelopment: summary.replaces === 'development',
    capabilities: summary.consent,
    uses: summary.uses,
    newUses: summary.newUses,
    requires: summary.requires,
    sharedUses: summary.sharedUses,
    adminPlaces: summary.adminPlaces,
    newAdminPlaces: summary.newAdminPlaces,
    changelog: summary.changelog,
    staged: summary.staged ? summary.shade : null
  }
}

/** A sandbox package's consent on the install screen: an untrusted plugin, with no uses, requirements or admin places. */
export function sandboxInstallConsent(consent: PluginConsent): InstallConsent {
  return {
    path: 'sandbox',
    name: consent.name,
    version: consent.version,
    description: consent.description,
    author: consent.author,
    previousVersion: consent.installed?.version ?? null,
    signer: consent.signature,
    losesSignature: consent.losesSignature,
    replacesDevelopment: false,
    capabilities: consent.consent,
    uses: [],
    newUses: [],
    requires: [],
    sharedUses: [],
    adminPlaces: null,
    newAdminPlaces: {},
    changelog: consent.changelog,
    staged: null
  }
}

/**
 * What the admin agrees to on the install screen: each capability it listed, required ones on and optional ones as
 * switched (`on`: name → whether it is on); an update starts from what was on.
 */
export function acceptedCapabilities(consent: InstallConsent, on: Readonly<Record<string, boolean>>): Record<string, { on: boolean }> {
  return Object.fromEntries(consent.capabilities.capabilities.map(item => [item.name, { on: item.need === 'required' || !!on[item.name] }]))
}

/** The optional capabilities' switches as the screen opens: what was on for an update, off for a new one. */
export function optionalSwitches(consent: InstallConsent): Record<string, boolean> {
  return Object.fromEntries(consent.capabilities.capabilities.filter(item => item.need === 'optional').map(item => [item.name, item.on]))
}
