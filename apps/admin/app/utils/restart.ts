/** What a restart looks like from the browser: SHADE still serving the old packages, down or starting, restarted, or not back in time. */
export type RestartPhase = 'stopping' | 'starting' | 'ready' | 'failed'

export interface RestartTiming {
  /** Milliseconds between two checks. */
  everyMs: number
  /** Not restarted by then: the restart failed. */
  giveUpMs: number
}

export const RESTART_TIMING: RestartTiming = { everyMs: 1000, giveUpMs: 120000 }

/**
 * One look at SHADE: restarted (it answers and no longer waits for a restart), still the old process (it answers and
 * still waits: stopping, or with zero downtime another container that has not restarted yet), on its way (`/health`
 * says not ready, or no answer at all).
 */
export type HealthAnswer = 'ready' | 'stopping' | 'starting' | 'gone'

/**
 * Follows a restart: `onPhase` hears stopping → starting → ready, or failed. Ready is a process that answers and has
 * the packages loaded, so with zero downtime, where another container answers throughout, it is ready only once one
 * that restarted answers. Resolves with the last phase; `stopped` ends it early (leaving the page).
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
  let phase: RestartPhase = 'stopping'
  onPhase(phase)
  while (!options.stopped?.()) {
    const answer = await check()
    if (answer === 'ready') {
      onPhase('ready')
      return 'ready'
    }
    const next = answer === 'stopping' ? 'stopping' : 'starting'
    if (next !== phase) onPhase(phase = next)
    if (now() - begun >= timing.giveUpMs) {
      onPhase('failed')
      return 'failed'
    }
    await sleep(timing.everyMs)
  }
  return phase
}

/** Looks once: `/health` (the `X-Shade-Unready` header says why not), then whether the packages still wait for a restart. */
export async function checkHealth(): Promise<HealthAnswer> {
  try {
    const health = await fetch('/health', { cache: 'no-store', signal: AbortSignal.timeout(5000) })
    if (!health.ok) return health.headers.get('X-Shade-Unready') === 'stopping' ? 'stopping' : 'starting'
    const packages = await fetch('/api/packages/packages', { cache: 'no-store', signal: AbortSignal.timeout(5000) })
    if (!packages.ok) return 'starting'
    return (await packages.json() as { restartPending?: boolean }).restartPending ? 'stopping' : 'ready'
  } catch {
    return 'gone'
  }
}
