import { describe, expect, it } from 'vitest'
import { followRestart, type HealthAnswer, type RestartPhase, type RestartTiming } from '../../../app/utils/restart.ts'

const timing: RestartTiming = { everyMs: 1000, handoverMs: 5000, giveUpMs: 20000 }

/** Runs a restart on a fake clock: each health check answers the next of `answers` (the last one repeats). */
async function run(answers: HealthAnswer[]) {
  let at = 0
  let i = 0
  const phases: RestartPhase[] = []
  const last = await followRestart(
    async () => answers[Math.min(i++, answers.length - 1)]!,
    phase => phases.push(phase),
    { timing, now: () => at, sleep: async (ms) => { at += ms } }
  )
  return { last, phases }
}

describe('followRestart', () => {
  it('goes through stopping and starting to ready once SHADE answers again', async () => {
    const { last, phases } = await run(['ready', 'stopping', 'gone', 'starting', 'ready'])
    expect(last).toBe('ready')
    expect(phases).toEqual(['stopping', 'starting', 'ready'])
  })

  it('shows stopping while health says so, then starting', async () => {
    const { phases } = await run(['stopping', 'starting', 'ready'])
    expect(phases).toEqual(['stopping', 'starting', 'ready'])
  })

  it('counts another container answering throughout as ready, after the handover time', async () => {
    const { last, phases } = await run(['ready'])
    expect(last).toBe('ready')
    expect(phases).toEqual(['stopping', 'ready'])
  })

  it('fails when SHADE does not come back in time', async () => {
    const { last, phases } = await run(['ready', 'gone'])
    expect(last).toBe('failed')
    expect(phases).toEqual(['stopping', 'starting', 'failed'])
  })

  it('stops quietly when asked to', async () => {
    let calls = 0
    const phases: RestartPhase[] = []
    await followRestart(async () => 'gone', phase => phases.push(phase), { timing, now: () => 0, sleep: async () => {}, stopped: () => calls++ > 2 })
    expect(phases).not.toContain('failed')
  })
})
