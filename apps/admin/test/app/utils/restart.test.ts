import { describe, expect, it } from 'vitest'
import { followRestart, type HealthAnswer, type RestartPhase, type RestartTiming } from '../../../app/utils/restart.ts'

const timing: RestartTiming = { everyMs: 1000, giveUpMs: 20000 }

/** Runs a restart on a fake clock: each check answers the next of `answers` (the last one repeats). */
async function run(answers: HealthAnswer[]) {
  let at = 0
  let i = 0
  const phases: RestartPhase[] = []
  const last = await followRestart(
    async () => answers[Math.min(i++, answers.length - 1)]!,
    phase => phases.push(phase),
    { timing, now: () => at, sleep: async (ms) => { at += ms } }
  )
  return { last, phases, checks: i }
}

describe('followRestart', () => {
  it('goes through stopping and starting to ready once a restarted SHADE answers', async () => {
    const { last, phases } = await run(['stopping', 'stopping', 'gone', 'starting', 'ready'])
    expect(last).toBe('ready')
    expect(phases).toEqual(['stopping', 'starting', 'ready'])
  })

  it('stays on stopping while a container that has not restarted answers (zero downtime), and only then is ready', async () => {
    const { last, phases, checks } = await run(['stopping', 'stopping', 'stopping', 'ready'])
    expect(last).toBe('ready')
    expect(phases).toEqual(['stopping', 'ready'])
    expect(checks).toBe(4)
  })

  it('fails when SHADE does not come back in time', async () => {
    const { last, phases } = await run(['stopping', 'gone'])
    expect(last).toBe('failed')
    expect(phases).toEqual(['stopping', 'starting', 'failed'])
  })

  it('fails when the old process answers for good', async () => {
    const { last } = await run(['stopping'])
    expect(last).toBe('failed')
  })

  it('stops quietly when asked to', async () => {
    let calls = 0
    const phases: RestartPhase[] = []
    const last = await followRestart(async () => 'gone', phase => phases.push(phase), { timing, now: () => 0, sleep: async () => {}, stopped: () => calls++ > 2 })
    expect(last).toBe('starting')
    expect(calls).toBe(4)
    expect(phases).toEqual(['stopping', 'starting'])
  })
})
