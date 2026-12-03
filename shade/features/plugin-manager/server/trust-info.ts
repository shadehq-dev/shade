import { desc, eq, isNull } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import type { ShadePlugin } from '../../../kernel/plugins/define.ts'
import { installedPlugins } from '../../../kernel/plugins/loader.ts'
import { keyFingerprint } from '../../../kernel/plugins/signing.ts'
import type { PluginTrust } from '../../../kernel/plugins/trust.ts'
import { teamMemberNames } from '../../team/server/index.ts'
import type { ApprovedPackageView, PluginTrustView, TrustInfo } from '../shared/trust.ts'
import { pluginApprovals } from './approvals.sql.ts'
import { pluginPackages } from './packages.sql.ts'
import { untrustedPluginSettings } from './untrusted.sql.ts'
import { db } from './data.ts'

/*
 * Trust as the Plugins page shows it (decision 0011): the instance's trust card (which keys it trusts, whether approvals
 * are on and what was approved, whether untrusted plugins are allowed, how many plugins of each kind it runs) and each
 * plugin's badge. Both are read from what SHADE worked out (`trustOf`, at start) and its records, never from a plugin.
 */

/** What the API's configuration says about trust (`config.ts` is the only reader of the environment). */
export interface InstanceTrustConfig {
  trustedPluginKeys: readonly { name: string, publicKey: string }[]
  /** `SHADE_PLUGIN_APPROVAL` (decision 0011 point 6). */
  pluginApprovals: boolean
  /** Development folders loaded (`SHADE_DEV_PLUGINS`). */
  devPlugins: readonly string[]
}

/**
 * The installed packages an admin approved whose approval holds (not revoked), newest first, with their hashes and
 * who approved them, by name. None while approvals are off: they are ignored at start then.
 */
async function approvedPackages(ctx: ServiceContext): Promise<ApprovedPackageView[]> {
  const rows = await db(ctx).select({
    id: pluginApprovals.id,
    name: pluginApprovals.name,
    version: pluginApprovals.version,
    hash: pluginApprovals.hash,
    approvedById: pluginApprovals.approvedBy,
    approvedAt: pluginApprovals.approvedAt
  })
    .from(pluginPackages)
    .innerJoin(pluginApprovals, eq(pluginApprovals.id, pluginPackages.approvalId))
    .where(isNull(pluginApprovals.revokedAt))
    .orderBy(desc(pluginApprovals.approvedAt))
  const approvers = await teamMemberNames(ctx, rows.map(row => row.approvedById))
  return rows.map(({ approvedById, ...row }) => ({ ...row, approvedBy: (approvedById && approvers.get(approvedById)) || null, approvedAt: row.approvedAt.toISOString() }))
}

/**
 * The instance's trust card (`GET /api/plugins/trust`). Permission: `plugins.read`.
 * - `keys`: each trusted key's name and fingerprint (the first 8 hex characters of SHA-256 of the key), never the key.
 * - `approvalsOn`: `SHADE_PLUGIN_APPROVAL`, as the API passes it; `approved`: the installed approved packages with their
 *   hashes while it is on.
 * - `untrustedAllowed`: the "Allow untrusted plugins" switch (off by default).
 * - `counts`: the plugins this process runs, trusted (server packages and development folders) and untrusted.
 */
export async function instanceTrust(ctx: ServiceContext, config: InstanceTrustConfig): Promise<TrustInfo> {
  assertCan(ctx.actor, 'plugins.read')
  const [uploads] = await db(ctx).select({ allowed: untrustedPluginSettings.allowed }).from(untrustedPluginSettings).where(eq(untrustedPluginSettings.id, 1))
  const plugins = installedPlugins()
  const untrusted = plugins.filter(plugin => plugin.sandbox).length
  return {
    keys: config.trustedPluginKeys.map(key => ({ name: key.name, fingerprint: keyFingerprint(key.publicKey) })),
    approvalsOn: config.pluginApprovals,
    approved: config.pluginApprovals ? await approvedPackages(ctx) : [],
    untrustedAllowed: uploads?.allowed ?? false,
    development: config.devPlugins.length > 0,
    counts: { trusted: plugins.length - untrusted, untrusted }
  }
}

/**
 * A plugin's badge: an untrusted plugin's from its sandbox package (who signed it, as checked at install); a trusted
 * plugin's from the trust worked out at start (`trust`: name → `trustOf`'s answer), without the development folder's
 * path, and for an approved one the approver's name (`approvers`: team member id → name; null when the account was
 * deleted since). Null for a plugin that this process loaded in none of those ways (core's own tests load fixtures
 * directly).
 */
export function pluginTrustView(plugin: ShadePlugin, trust: Readonly<Record<string, PluginTrust>>, approvers: ReadonlyMap<string, string> = new Map()): PluginTrustView | null {
  if (plugin.sandbox) return { level: 'untrusted', by: 'sandbox', signedBy: plugin.sandbox.signedBy ?? null }
  const known = Object.hasOwn(trust, plugin.name) ? trust[plugin.name]! : null
  if (!known || known.level !== 'trusted') return null
  switch (known.by) {
    case 'signature': return { level: 'trusted', by: 'signature', signedBy: known.key }
    case 'approval': return { level: 'trusted', by: 'approval', approvedBy: known.approvedBy ? approvers.get(known.approvedBy) ?? null : null, approvedAt: known.approvedAt, hash: known.hash }
    case 'development': return { level: 'trusted', by: 'development' }
  }
}
