/** What a restart looks like from the browser: SHADE still answering, going down, on its way back, back, or not back in time. */
export type RestartPhase = 'stopping' | 'starting' | 'ready' | 'failed'

export interface RestartTiming {
  /** Milliseconds between two health checks. */
  everyMs: number
  /** Still answering this long without ever going down: another container took over (zero downtime), so it counts as restarted. */
  handoverMs: number
  /** Not back by then: the restart failed. */
  giveUpMs: number
}

export const RESTART_TIMING: RestartTiming = { everyMs: 1000, handoverMs: 12000, giveUpMs: 120000 }

/** One answer of `/health`: ready, or why not (the `X-Shade-Unready` header), or no answer at all. */
export type HealthAnswer = 'ready' | 'stopping' | 'starting' | 'gone'

/**
 * Follows a restart through `/health` (decision 0004 point 13): `onPhase` hears stopping → starting → ready, or failed.
 * With zero downtime another container answers throughout, so a health that never goes down for `handoverMs` is
 * ready too. Resolves with the last phase; `stop` ends it early (leaving the page).
 */
export async function followRestart(
  check: () => Promise<HealthAnswer>,
  onPhase: (phase: RestartPhase) => void,
  options: { timing?: RestartTiming, now?: () => number, sleep?: (ms: number) => Promise<void>, stopped?: () => boolean } = {}
): Promise<RestartPhase> {
  const timing = options.timing ?? RESTART_TIMING
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const begun = now()
  let wentDown = false
  let phase: RestartPhase = 'stopping'
  onPhase(phase)
  while (!options.stopped?.()) {
    const answer = await check()
    const elapsed = now() - begun
    if (answer === 'ready') {
      if (wentDown || elapsed >= timing.handoverMs) {
        onPhase('ready')
        return 'ready'
      }
    } else {
      wentDown = true
      const next = answer === 'stopping' ? 'stopping' : 'starting'
      if (next !== phase) onPhase(phase = next)
    }
    if (elapsed >= timing.giveUpMs) {
      onPhase('failed')
      return 'failed'
    }
    await sleep(timing.everyMs)
  }
  return phase
}

/** Asks `/health` once. */
export async function checkHealth(): Promise<HealthAnswer> {
  try {
    const response = await fetch('/health', { cache: 'no-store' })
    if (response.ok) return 'ready'
    return response.headers.get('X-Shade-Unready') === 'stopping' ? 'stopping' : 'starting'
  } catch {
    return 'gone'
  }
}
