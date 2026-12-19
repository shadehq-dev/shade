import type { MaintenanceInfo } from '@shadestack/core/schema'

/** The admin's message when an answer is the maintenance refusal (503, `api.errors.maintenance`), else undefined. */
export function maintenanceRefusalOf(error: unknown): { message: string | null } | undefined {
  if ((error as { statusCode?: number } | null)?.statusCode !== 503) return undefined
  const body = apiErrorOf(error)
  if (body?.key !== 'api.errors.maintenance') return undefined
  const message = body.params?.message
  return { message: typeof message === 'string' ? message : null }
}

/**
 * Maintenance mode in the admin (decision 0004 point 14): `state` for admins (the banner, Settings), `closed` once the API
 * refused this team member (the "back soon" screen, `/maintenance`, with the admin's message). Shared across the app.
 */
export function useMaintenance() {
  const state = useState<MaintenanceInfo | null>('maintenance:state', () => null)
  const closed = useState<{ message: string | null } | null>('maintenance:closed', () => null)

  /**
   * Reads `GET /api/maintenance`. While it is on only admins get an answer; anyone else gets the refusal, which sets
   * `closed`. Other failures (signed out, the API away) leave both as they were.
   */
  async function load(): Promise<void> {
    try {
      state.value = await $fetch<MaintenanceInfo>('/api/maintenance', { headers: BACKGROUND_REQUEST })
      closed.value = null
    } catch (error) {
      const refused = maintenanceRefusalOf(error)
      if (refused) closed.value = refused
    }
  }

  /** `PUT /api/maintenance` (`maintenance.manage`, audited): switches it, or changes its message while it is on. */
  async function set(on: boolean, message: string | null): Promise<void> {
    state.value = await $fetch<MaintenanceInfo>('/api/maintenance', { method: 'PUT', body: { on, message: on ? message : null } })
  }

  return { state, closed, load, set }
}
