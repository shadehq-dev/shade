/** The severities that fail the check. */
export const FAILING: Set<string>
/** How many days a recorded reason holds before it must be reviewed again. */
export const REVIEW_DAYS: number
/** Whether a reason reviewed on `reviewed` (YYYY-MM-DD) is due again on `today`. */
export function reviewDue(reviewed: string | undefined, today: string): boolean
export interface AuditEntry {
  id: string
  severity: string
  module: string
  title: string
  paths: string[]
  /** For a failing advisory whose reason is due for review: when it was last reviewed. */
  due?: string
}
export interface Reason {
  reason: string
  /** The projects (first step of pnpm's paths) the reason holds for. */
  importers: string[]
  reviewed?: string
}
/** An audit judged against the recorded reasons. */
export function judge(audit: unknown, reasons: Record<string, Partial<Reason>>, today?: string): {
  failing: AuditEntry[]
  reviewed: (AuditEntry & { reason: string })[]
  minor: AuditEntry[]
  stale: string[]
}
/** The recorded reasons in `dir` (`dependency-audit.json`), or none. */
export function readReasons(dir: string): Record<string, Partial<Reason>>
