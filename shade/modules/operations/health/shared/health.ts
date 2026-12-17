/*
 * The health part's shapes (decision 0003 point 20.6, decision 0018 point 13.10), browser-safe: each module's
 * health and the outside services SHADE stopped calling for a while, on the Modules page beside the modules' health.
 */
import * as z from 'zod'
import type { ModuleHealth } from '../../../../kernel/module-switch.ts'

/** Each module's health, beside the modules' (decision 0003, point 20.6): from `GET /api/modules/health`, measured by the kernel's fault boundary. */
export type { ModuleHealth }

/**
 * An outside service SHADE has stopped calling for a while (decision 0018 point 13.10): a breaker that is not closed. The
 * owner is a core feature (`payments`, `email`…) or `package:<name>`; the last failure a status or a reason only.
 */
export interface OutsideService {
  key: string
  owner: string
  host: string
  state: 'open' | 'half-open'
  since: string
  /** Open: when the next call may try; half-open: when the try under way gives up its turn. */
  retryAt: string
  lastFailure: string | null
}

/** `POST /api/outside-services/retry`: "Try now" for one breaker. */
export const RetryOutsideServiceInput = z.strictObject({ key: z.string().min(3).max(300) })
export type RetryOutsideServiceInput = z.infer<typeof RetryOutsideServiceInput>
