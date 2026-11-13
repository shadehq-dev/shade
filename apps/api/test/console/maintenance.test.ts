import { describe, expect, it } from 'vitest'
import { runMaintenance, type MaintenanceDeps } from '../../src/console/maintenance.ts'
import { validation } from '@shadestack/core/services'

/* `node console/maintenance.mjs on|off [--message <text>]` (decision 0002 point 16.4): the way back without the admin. */
describe('the maintenance command', () => {
  function deps(changed = true, error?: Error) {
    const calls: [boolean, string | null][] = []
    const out: string[] = []
    const real: MaintenanceDeps = {
      switch: async (on, message) => {
        calls.push([on, message])
        if (error) throw error
        return changed
      },
      out: line => void out.push(line)
    }
    return { real, calls, out }
  }

  it('switches on with a message and off, and says what it did', async () => {
    const on = deps()
    expect(await runMaintenance(['on', '--message', 'Back at noon'], on.real)).toBe(0)
    expect(on.calls).toEqual([[true, 'Back at noon']])
    expect(on.out[0]).toMatch(/^Maintenance mode is on/)
    const off = deps()
    expect(await runMaintenance(['off'], off.real)).toBe(0)
    expect(off.calls).toEqual([[false, null]])
    expect(off.out).toEqual(['Maintenance mode is off: the instance serves everyone again.'])
  })

  it('says when nothing changed', async () => {
    const run = deps(false)
    expect(await runMaintenance(['off'], run.real)).toBe(0)
    expect(run.out).toEqual(['Maintenance mode was already off. Nothing was changed.'])
  })

  it('refuses anything else with the usage, and a message the service refuses with its words', async () => {
    for (const argv of [[], ['maybe'], ['off', '--message', 'x'], ['on', 'extra'], ['on', '--force']]) {
      const run = deps()
      expect(await runMaintenance(argv, run.real), argv.join(' ')).toBe(1)
      expect(run.out).toEqual(['usage: maintenance on [--message <text>] | off'])
      expect(run.calls).toEqual([])
    }
    const refused = deps(true, validation({ key: 'settings.errors.maintenanceMessage' }, 'The message is plain text on one line, without angle brackets'))
    expect(await runMaintenance(['on', '--message', '<b>'], refused.real)).toBe(1)
    expect(refused.out[0]).toBe('VALIDATION: The message is plain text on one line, without angle brackets')
  })
})
