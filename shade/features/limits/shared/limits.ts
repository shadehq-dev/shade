/*
 * Usage limits per instance (decision 0002 point 17): what an operator may cap, in the server's environment. Browser-safe: the
 * names and the Usage card's shape.
 */

/** Every limit, by name. The environment's variable is `SHADE_LIMIT_<NAME>` (`STORAGE_MB`, `EMAILS_PER_DAY`…). */
export const LIMIT_NAMES = ['storage', 'database', 'entries', 'team-members', 'accounts', 'emails-per-day', 'queued-jobs', 'api-requests'] as const
export type LimitName = typeof LIMIT_NAMES[number]

/** The limits counted in megabytes; the others are counts. */
export const LIMITS_IN_MB: ReadonlySet<LimitName> = new Set(['storage', 'database'])

/** One limit as the Usage card shows it. */
export interface LimitUsage {
  limit: LimitName
  /** In bytes for storage and the database, otherwise a count. */
  used: number
  /** The maximum, in the same unit; null for no limit. */
  max: number | null
  /** 0 below 80%, 80 from 80%, 100 at or over the maximum. */
  level: 0 | 80 | 100
  /** When this count was taken (the snapshot's time); null when it is counted live. */
  takenAt: string | null
}

export interface UsageOverview {
  limits: LimitUsage[]
  /** When the worker last took the snapshot; null before the first. */
  takenAt: string | null
}
