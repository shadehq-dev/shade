/** The severities that fail the check. */
export const FAILING: Set<string>
export interface AuditEntry {
  id: string
  severity: string
  module: string
  title: string
  paths: string[]
}
export interface Reason {
  reason: string
  /** The projects (first step of pnpm's paths) the reason holds for. */
  importers: string[]
  reviewed?: string
}
/** An audit judged against the recorded reasons. */
export function judge(audit: unknown, reasons: Record<string, Partial<Reason>>): {
  failing: AuditEntry[]
  reviewed: (AuditEntry & { reason: string })[]
  minor: AuditEntry[]
  stale: string[]
}
/** The recorded reasons in `dir` (`dependency-audit.json`), or none. */
export function readReasons(dir: string): Record<string, Partial<Reason>>
