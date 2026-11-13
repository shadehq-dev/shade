import { isTracing } from '@shadestack/core/services'
import { afterEach, describe, expect, it } from 'vitest'
import { startTelemetry, type Telemetry } from '../../src/telemetry/start.ts'

/*
 * Start-up (decision 0019 point 11.3): without an endpoint nothing is started and the port stays a no-op; with one the OTLP
 * exporters are set, and stopping takes them away again.
 */

describe('startTelemetry', () => {
  let started: Telemetry | null = null
  afterEach(async () => {
    await started?.stop()
    started = null
  })

  it('does nothing without an endpoint', async () => {
    expect(await startTelemetry({ telemetry: null, SHADE_API_ROLE: 'admin' })).toBeNull()
    expect(isTracing()).toBe(false)
  })

  it('sets the exporters with one, and stop undoes it', async () => {
    started = await startTelemetry({ telemetry: { endpoint: 'http://127.0.0.1:9', headers: {}, serviceName: 'shade' }, SHADE_API_ROLE: 'worker' })
    expect(started).not.toBeNull()
    expect(isTracing()).toBe(true)
    await started!.stop()
    started = null
    expect(isTracing()).toBe(false)
  })
})
