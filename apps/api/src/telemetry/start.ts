import type { Config } from '../config.ts'

/** What `startTelemetry` hands back: flushes what is queued and stops the exporters (shutdown). */
export interface Telemetry {
  stop: () => Promise<void>
}

/**
 * Starts the OpenTelemetry exporters when the operator set an endpoint (decision 0018 point 11.3), and sets the kernel's
 * trace port to them. Without one it does nothing, and no OpenTelemetry module is ever loaded: the packages are in
 * `otel.ts` only, imported here on demand, so an instance without an exporter pays nothing, and the admin's bundle (which
 * reaches the kernel's port) never meets them.
 */
export async function startTelemetry(config: Pick<Config, 'telemetry' | 'SHADE_API_ROLE'>): Promise<Telemetry | null> {
  if (!config.telemetry) return null
  const { startOtel } = await import('./otel.ts')
  return startOtel({ ...config.telemetry, role: config.SHADE_API_ROLE })
}
