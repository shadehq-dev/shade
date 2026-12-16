import { serviceUnavailable, type ShadeError } from './errors.ts'

/*
 * Maintenance mode (decision 0004 point 14): whether this container is closed to everyone but admins. Browser-safe (no imports of
 * other parts), like the module switch (`kernel/module-switch.ts`). Two ways in:
 * - the switch, stored in Postgres by `settings` (`modules/settings/settings/server/maintenance.ts`), which every container
 *   follows on the `maintenance` channel and re-reads every 5 seconds (`setMaintenance`);
 * - `SHADE_MAINTENANCE=true` in the container's environment (`setMaintenanceForced`, from apps/api's config), which wins
 *   whatever the row says, until the container restarts without it.
 *
 * What reads it: the API's gate (`apps/api/src/http/middleware/maintenance.ts`), the scheduler (due times are skipped),
 * the queue consumer (it claims nothing), the processes (stopped while it is on) and the rebuild trigger (held). Until it
 * is set, it is off (tests, scripts).
 */

/** The switch as Postgres holds it. */
export interface StoredMaintenance {
  on: boolean
  /** The admin's message to visitors and the team: plain text, at most 200 characters; null for none. */
  message: string | null
  /** When it was switched on (ISO); null while it is off. */
  since: string | null
  /** Who switched it on: a team member's name, or `system` (the console command, a restore); null while it is off. */
  by: string | null
}

export const MAINTENANCE_OFF: StoredMaintenance = { on: false, message: null, since: null, by: null }

/** How long a client waits before it asks again (`Retry-After`, seconds). */
export const MAINTENANCE_RETRY_AFTER_S = 120

/** The longest message an admin may give. */
export const MAINTENANCE_MESSAGE_MAX = 200

let stored: StoredMaintenance = MAINTENANCE_OFF
let forced = false
const listeners = new Set<(on: boolean) => void>()

function changed(before: boolean): void {
  const after = isMaintenanceOn()
  if (before === after) return
  for (const listener of listeners) {
    try {
      listener(after)
    } catch {
      // One listener's failure never keeps the others from hearing it.
    }
  }
}

/** Sets the switch as read from Postgres. No argument resets it: off (as tests do between runs). */
export function setMaintenance(state: StoredMaintenance = MAINTENANCE_OFF): void {
  const before = isMaintenanceOn()
  stored = { ...state }
  changed(before)
}

/** `SHADE_MAINTENANCE=true`: this container is in maintenance whatever the row says. */
export function setMaintenanceForced(value: boolean): void {
  const before = isMaintenanceOn()
  forced = value
  changed(before)
}

/** Whether the environment forces maintenance on this container. */
export function isMaintenanceForced(): boolean {
  return forced
}

/** Whether this container is in maintenance: the environment's or the switch's. */
export function isMaintenanceOn(): boolean {
  return forced || stored.on
}

/** The switch as last read, and whether the environment forces it. */
export function maintenanceState(): StoredMaintenance & { forced: boolean } {
  return { ...stored, forced }
}

/**
 * Calls `listener` each time this container goes into or out of maintenance (never for a message change only).
 * Returns a function that stops it.
 */
export function onMaintenanceChange(listener: (on: boolean) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * The refusal while it is on (UNAVAILABLE, 503): only the code, the key and the admin's message (`params.message`),
 * never why, a version or an error. The API adds `Retry-After: 120`.
 */
export function maintenanceRefusal(): ShadeError {
  const message = forced ? null : stored.message
  return serviceUnavailable(
    { key: 'api.errors.maintenance', ...(message ? { params: { message } } : {}) },
    message ?? 'This service is closed for maintenance. Try again later.'
  )
}

/** Whether an error is the maintenance refusal. */
export function isMaintenanceRefusal(error: { key?: string | undefined }): boolean {
  return error.key === 'api.errors.maintenance'
}
