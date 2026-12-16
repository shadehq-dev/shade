import * as z from 'zod'
import { MAINTENANCE_MESSAGE_MAX } from '../../../../kernel/maintenance.ts'

/** Maintenance mode as the admin shows it (decision 0004 point 14). */
export interface MaintenanceInfo {
  on: boolean
  /** The admin's message; null for none. */
  message: string | null
  /** When it was switched on; null while it is off. */
  since: string | null
  /** Who switched it on (a team member's name, or the system's); null while it is off. */
  by: string | null
  /** `SHADE_MAINTENANCE=true` keeps this container in maintenance whatever the switch says: only a restart without it ends it. */
  forced: boolean
}

/** Plain text: no control characters, no markup. A frontend shows it as text. */
export const MaintenanceMessage = z.string().trim().max(MAINTENANCE_MESSAGE_MAX)
  .refine(value => !/[\p{Cc}<>]/u.test(value), { message: 'The message is plain text on one line, without angle brackets', params: { key: 'settings.errors.maintenanceMessage' } })

export const SetMaintenanceInput = z.object({
  on: z.boolean(),
  /** Only with `on`; left out or empty for none. */
  message: MaintenanceMessage.nullable().optional()
})
export type SetMaintenanceInput = z.infer<typeof SetMaintenanceInput>
