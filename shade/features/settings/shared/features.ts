import * as z from 'zod'
import type { FeatureState } from '../../../kernel/features.ts'

export type { FeatureState }

/** Why a feature is failing, as its health measured it (decision 0004, point 20.6); the admin shows each in its own words. */
export type FeatureProblem
  = | { kind: 'schedule', schedule: string }
    | { kind: 'errors', count: number }
    | { kind: 'jobs', count: number }

/** One optional core feature and whether it is on (decision 0004, point 20.5), or paused (point 6). */
export interface FeatureInfo {
  /** The feature's folder name: `calendars`, `payments`, `data`, `forms`, `webhooks`, `live`, `notify`, `files`. */
  name: string
  /** False when an admin switched it off. A paused feature is still enabled. */
  enabled: boolean
  /** `off` before `paused`. */
  state: FeatureState
  /** When it was paused; null unless `state` is `paused`. */
  pausedAt: string | null
  /** What was failing when it was paused; empty unless `state` is `paused`. */
  pausedReason: FeatureProblem[]
}

export const SetFeatureInput = z.object({ enabled: z.boolean() })
export type SetFeatureInput = z.infer<typeof SetFeatureInput>
