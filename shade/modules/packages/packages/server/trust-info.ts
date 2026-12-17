import { desc, eq, isNull } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import type { ShadeModule } from '../../../../kernel/modules/define.ts'
import { installedModules } from '../../../../kernel/modules/loader.ts'
import { keyFingerprint } from '../../../../kernel/modules/signing.ts'
import type { ModuleTrust } from '../../../../kernel/modules/trust.ts'
import { teamMemberNames } from '../../../team/team/server/index.ts'
import type { ApprovedPackageView, ModuleTrustView, TrustInfo } from '../shared/trust.ts'
import { moduleApprovals } from './approvals.sql.ts'
import { modulePackages } from './packages.sql.ts'
import { untrustedModuleSettings } from './untrusted.sql.ts'
import { db } from './data.ts'

/*
 * Trust as the Modules page shows it (decision 0011): the instance's trust card (which keys it trusts, whether approvals
 * are on and what was approved, whether untrusted modules are allowed, how many modules of each kind it runs) and each
 * module's badge. Both are read from what SHADE worked out (`trustOf`, at start) and its records, never from a module.
 */

/** What the API's configuration says about trust (`config.ts` is the only reader of the environment). */
export interface InstanceTrustConfig {
  trustedModuleKeys: readonly { name: string, publicKey: string }[]
  /** `SHADE_PACKAGE_APPROVAL` (decision 0011 point 6). */
  moduleApprovals: boolean
  /** Development folders loaded (`SHADE_DEV_MODULES`). */
  devModules: readonly string[]
}

/**
 * The installed packages an admin approved whose approval holds (not revoked), newest first, with their hashes and
 * who approved them, by name. None while approvals are off: they are ignored at start then.
 */
async function approvedPackages(ctx: ServiceContext): Promise<ApprovedPackageView[]> {
  const rows = await db(ctx).select({
    id: moduleApprovals.id,
    name: moduleApprovals.name,
    version: moduleApprovals.version,
    hash: moduleApprovals.hash,
    approvedById: moduleApprovals.approvedBy,
    approvedAt: moduleApprovals.approvedAt
  })
    .from(modulePackages)
    .innerJoin(moduleApprovals, eq(moduleApprovals.id, modulePackages.approvalId))
    .where(isNull(moduleApprovals.revokedAt))
    .orderBy(desc(moduleApprovals.approvedAt))
  const approvers = await teamMemberNames(ctx, rows.map(row => row.approvedById))
  return rows.map(({ approvedById, ...row }) => ({ ...row, approvedBy: (approvedById && approvers.get(approvedById)) || null, approvedAt: row.approvedAt.toISOString() }))
}

/**
 * The instance's trust card (`GET /api/packages/trust`). Permission: `packages.read`.
 * - `keys`: each trusted key's name and fingerprint (the first 8 hex characters of SHA-256 of the key), never the key.
 * - `approvalsOn`: `SHADE_PACKAGE_APPROVAL`, as the API passes it; `approved`: the installed approved packages with their
 *   hashes while it is on.
 * - `untrustedAllowed`: the "Allow untrusted modules" switch (off by default).
 * - `counts`: the modules this process runs, trusted (server packages and development folders) and untrusted.
 */
export async function instanceTrust(ctx: ServiceContext, config: InstanceTrustConfig): Promise<TrustInfo> {
  assertCan(ctx.actor, 'packages.read')
  const [uploads] = await db(ctx).select({ allowed: untrustedModuleSettings.allowed }).from(untrustedModuleSettings).where(eq(untrustedModuleSettings.id, 1))
  const modules = installedModules()
  const untrusted = modules.filter(plugin => plugin.sandbox).length
  return {
    keys: config.trustedModuleKeys.map(key => ({ name: key.name, fingerprint: keyFingerprint(key.publicKey) })),
    approvalsOn: config.moduleApprovals,
    approved: config.moduleApprovals ? await approvedPackages(ctx) : [],
    untrustedAllowed: uploads?.allowed ?? false,
    development: config.devModules.length > 0,
    counts: { trusted: modules.length - untrusted, untrusted }
  }
}

/**
 * A module's badge: an untrusted module's from its sandbox package (who signed it, as checked at install); a trusted
 * module's from the trust worked out at start (`trust`: name → `trustOf`'s answer), without the development folder's
 * path, and for an approved one the approver's name (`approvers`: team member id → name; null when the account was
 * deleted since). Null for a module that this process loaded in none of those ways (core's own tests load fixtures
 * directly).
 */
export function moduleTrustView(plugin: ShadeModule, trust: Readonly<Record<string, ModuleTrust>>, approvers: ReadonlyMap<string, string> = new Map()): ModuleTrustView | null {
  if (plugin.sandbox) return { level: 'untrusted', by: 'sandbox', signedBy: plugin.sandbox.signedBy ?? null }
  const known = Object.hasOwn(trust, plugin.name) ? trust[plugin.name]! : null
  if (!known || known.level !== 'trusted') return null
  switch (known.by) {
    case 'official': return { level: 'trusted', by: 'official', key: known.key }
    case 'signature': return { level: 'trusted', by: 'signature', signedBy: known.key }
    case 'approval': return { level: 'trusted', by: 'approval', approvedBy: known.approvedBy ? approvers.get(known.approvedBy) ?? null : null, approvedAt: known.approvedAt, hash: known.hash }
    case 'development': return { level: 'trusted', by: 'development' }
  }
}
