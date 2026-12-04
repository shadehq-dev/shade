import { afterEach, describe, expect, it } from 'vitest'
import * as z from 'zod'
import type { ServiceContext } from '../../kernel/context.ts'
import { defineModule } from '../../kernel/module.ts'
import { assertModuleOn, assertPartOn, isPartOn, moduleOfPart, moduleState, isModuleOn, isSwitchableModule, knownModules, knownParts, offModules, switchableModules, pausedModules, registerModules, setModuleSwitch } from '../../kernel/module-switch.ts'
import { registerCapability, requireCapability } from '../../kernel/modules/capabilities/index.ts'

/* The kernel's module switch (decision 0003, point 20.5): what can be switched, what is off, and what a module's call meets. */
describe('the module switch', () => {
  afterEach(() => setModuleSwitch([]))

  it('knows the modules and which can be switched off', () => {
    registerModules([
      defineModule({ name: 'forms', parts: ['forms'], always: false, switch: true }),
      defineModule({ name: 'content', parts: ['entries', 'fields'], always: true }),
      defineModule({ name: 'accounts', parts: ['accounts'], always: false })
    ])
    expect(knownModules()).toEqual(['forms', 'content', 'accounts'])
    expect(knownParts()).toEqual(['forms', 'entries', 'fields', 'accounts'])
    expect(switchableModules()).toEqual(['forms'])
    expect(isSwitchableModule('forms')).toBe(true)
    // Always on: no switch. Switched, but its switch is not built yet: nothing to switch.
    expect(isSwitchableModule('content')).toBe(false)
    expect(isSwitchableModule('accounts')).toBe(false)
    expect(isSwitchableModule('nothing')).toBe(false)
  })

  it('never lets a module that is always on be switched, even if a manifest says it has a switch', () => {
    registerModules([defineModule({ name: 'content', parts: ['entries'], always: true, switch: true })])
    expect(isSwitchableModule('content')).toBe(false)
    expect(switchableModules()).toEqual([])
  })

  it('has nothing off until it is set, and answers NOT_FOUND for what is off', () => {
    expect(isModuleOn('forms')).toBe(true)
    expect(() => assertModuleOn('forms')).not.toThrow()
    setModuleSwitch(['forms'])
    expect(offModules()).toEqual(['forms'])
    expect(() => assertModuleOn('forms')).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }))
    expect(isModuleOn('realtime')).toBe(true)
  })

  it('answers UNAVAILABLE (503) for a module that is paused, and treats it as not on for background work (decision 0003 point 20.6)', () => {
    setModuleSwitch([], ['forms'])
    expect(pausedModules()).toEqual(['forms'])
    expect(moduleState('forms')).toBe('paused')
    expect(isModuleOn('forms')).toBe(false)
    expect(() => assertModuleOn('forms')).toThrowError(expect.objectContaining({ code: 'UNAVAILABLE', key: 'settings.errors.modulePaused' }))
    expect(moduleState('realtime')).toBe('on')
  })

  it('says off before paused when a module is both', () => {
    setModuleSwitch(['forms'], ['forms'])
    expect(moduleState('forms')).toBe('off')
    expect(pausedModules()).toEqual([])
    expect(() => assertModuleOn('forms')).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }))
  })

  it('refuses a plugin’s call into the capability of a module that is off, with NOT_FOUND', async () => {
    registerModules([defineModule({ name: 'realtime', parts: ['realtime'], always: false, switch: true })])
    registerCapability({ name: 'realtime', feature: 'realtime', untrusted: true, params: z.strictObject({}), lines: () => [], canBeOptional: true, available: () => true })
    const ctx = { actor: { id: 'p', role: 'package', name: 'shop' } } as unknown as ServiceContext
    setModuleSwitch(['realtime'])
    await expect(requireCapability(ctx, 'realtime')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // Paused: the same refusal, but try again later.
    setModuleSwitch([], ['realtime'])
    await expect(requireCapability(ctx, 'realtime')).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  })
  it('switches a part with its module, whatever the part is called', () => {
    registerModules([
      defineModule({ name: 'm', parts: ['a', 'b'], always: false, switch: true }),
      defineModule({ name: 'core', parts: ['c'], always: true })
    ])
    expect(moduleOfPart('b')).toBe('m')
    expect(moduleOfPart('c')).toBe('core')
    setModuleSwitch(['m'])
    expect(isPartOn('b')).toBe(false)
    expect(() => assertPartOn('a')).toThrowError(expect.objectContaining({ code: 'NOT_FOUND', params: { module: 'm' } }))
    // Paused: the same module, the other refusal.
    setModuleSwitch([], ['m'])
    expect(isPartOn('a')).toBe(false)
    expect(() => assertPartOn('a')).toThrowError(expect.objectContaining({ code: 'UNAVAILABLE', params: { module: 'm' } }))
    // A part of an always-on module is on: nothing switches it.
    expect(isPartOn('c')).toBe(true)
    expect(() => assertPartOn('c')).not.toThrow()
    // An unknown part is on, on purpose (fail open): a name that is no part has no module to be off, and the architecture test holds every tag to a real part.
    expect(moduleOfPart('nothing')).toBeUndefined()
    expect(isPartOn('nothing')).toBe(true)
    expect(() => assertPartOn('nothing')).not.toThrow()
  })
})
