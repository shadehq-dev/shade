import * as z from 'zod'
import type { ModuleState } from '../../../kernel/module-switch.ts'

export type { ModuleState }

/** Why a feature is failing, as its health measured it (decision 0003, point 20.6); the admin shows each in its own words. */
export type ModuleProblem
  = | { kind: 'schedule', schedule: string }
    | { kind: 'errors', count: number }
    | { kind: 'jobs', count: number }

/** One switchable module and whether it is on (decision 0003, point 20.5), or paused (point 6). */
export interface ModuleInfo {
  /** The feature's folder name: `payments`, `data`, `webhooks`, `live`, `notify`, `files`. */
  name: string
  /** False when an admin switched it off. A paused feature is still enabled. */
  enabled: boolean
  /** `off` before `paused`. */
  state: ModuleState
  /** When it was paused; null unless `state` is `paused`. */
  pausedAt: string | null
  /** What was failing when it was paused; empty unless `state` is `paused`. */
  pausedReason: ModuleProblem[]
}

export const SetModuleInput = z.object({ enabled: z.boolean() })
export type SetModuleInput = z.infer<typeof SetModuleInput>
