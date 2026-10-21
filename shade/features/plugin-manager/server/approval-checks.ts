import type { AdvisoryList, ApprovalChecks } from '../shared/trust'

/*
 * The approval flow's checks of a server package (decision 0007 point 6), worked out from the package alone (the
 * source isn't on the instance): information for the admin, not a gate. Pure.
 *
 * Scaffold (plugin platform, Phase 3): the signature only.
 */

/** The `node:` built-ins flagged as risky on the approval screen. */
export const RISKY_NODE_MODULES = ['child_process', 'worker_threads', 'fs', 'net', 'http', 'https', 'dgram', 'vm', 'module', 'process', 'inspector'] as const

/** The checks of one server package (its files, `bundled` list and declaration) against the shipped advisory list. */
export function approvalChecks(pkg: Readonly<Record<string, unknown>>, advisories: AdvisoryList): ApprovalChecks {
  void [pkg, advisories]
  // TODO(Dimitri): The seven checks of §2.3, information only (plugin platform design §2.3 step 2: imports, code doing
  // more than declared, known-vulnerable dependencies, outbound hosts, no testing entries, environment reads,
  // stylesheet scoped).
  throw new Error('Not built yet: approvalChecks')
}
