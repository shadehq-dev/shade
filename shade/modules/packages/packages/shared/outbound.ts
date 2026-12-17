import * as z from 'zod'
import { OUTBOUND_LIMIT_DEFAULT } from '../../../../kernel/outbound-errors.ts'

/**
 * A module's calls out to one host as the Modules page shows them (decision 0011 point 13): calls in the last minute,
 * calls refused over the limit in the last hour, and the limit in force (the default, the module's own or an admin's,
 * whichever is lowest).
 */
export interface OutboundCall {
  plugin: string
  host: string
  calls: number
  throttled: number
  limit: number
}

/** The limits of a module: the one in force and where it comes from. */
export interface OutboundLimit {
  plugin: string
  limit: number
  declared: number | null
  admin: number | null
}

/** `PUT /api/packages/outbound-limits`: an admin's limit for one module; null takes it away. Never above the default. */
export const SetOutboundLimitInput = z.strictObject({
  plugin: z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/).max(100),
  callsPerMinute: z.number().int().min(1).max(OUTBOUND_LIMIT_DEFAULT).nullable()
})
export type SetOutboundLimitInput = z.infer<typeof SetOutboundLimitInput>

/** What the Modules page reads: the modules' calls out and the limits in force. */
export interface OutboundCalls {
  defaultLimit: number
  calls: OutboundCall[]
  limits: OutboundLimit[]
}
