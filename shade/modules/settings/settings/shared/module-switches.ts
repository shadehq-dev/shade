import * as z from 'zod'
import type { ModuleProblem, ModuleState } from '../../../../kernel/module-switch.ts'

export type { ModuleProblem, ModuleState }

/** One switchable module and whether it is on (decision 0003, point 20.5), or paused (point 6). */
export interface ModuleInfo {
  /** The module's name: `data`, `files`, `notify`, `realtime`, `search` or `webhooks`. */
  name: string
  /** False when an admin switched it off. A paused module is still enabled. */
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
