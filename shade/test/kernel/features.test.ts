import { afterEach, describe, expect, it } from 'vitest'
import * as z from 'zod'
import type { ServiceContext } from '../../kernel/context.ts'
import { defineFeature } from '../../kernel/feature.ts'
import { assertFeatureOn, featureState, isFeatureOn, isOptionalFeature, knownFeatures, offFeatures, optionalFeatures, pausedFeatures, registerFeatures, setFeatureSwitch } from '../../kernel/features.ts'
import { registerCapability, requireCapability } from '../../kernel/plugins/capabilities/index.ts'

/* The kernel's feature switch (decision 0004, point 20.5): what is optional, what is off, and what a plugin's call meets. */
describe('the feature switch', () => {
  afterEach(() => setFeatureSwitch([]))

  it('knows the features and which can be switched off', () => {
    registerFeatures({ forms: defineFeature({ optional: true, needs: [], tables: [] }), audit: defineFeature({ needs: [], tables: [] }) })
    expect(knownFeatures()).toEqual(['forms', 'audit'])
    expect(optionalFeatures()).toEqual(['forms'])
    expect(isOptionalFeature('forms')).toBe(true)
    expect(isOptionalFeature('audit')).toBe(false)
    expect(isOptionalFeature('nothing')).toBe(false)
  })

  it('has nothing off until it is set, and answers NOT_FOUND for what is off', () => {
    expect(isFeatureOn('forms')).toBe(true)
    expect(() => assertFeatureOn('forms')).not.toThrow()
    setFeatureSwitch(['forms'])
    expect(offFeatures()).toEqual(['forms'])
    expect(() => assertFeatureOn('forms')).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }))
    expect(isFeatureOn('payments')).toBe(true)
  })

  it('answers UNAVAILABLE (503) for a feature that is paused, and treats it as not on for background work (decision 0004 point 20.6)', () => {
    setFeatureSwitch([], ['forms'])
    expect(pausedFeatures()).toEqual(['forms'])
    expect(featureState('forms')).toBe('paused')
    expect(isFeatureOn('forms')).toBe(false)
    expect(() => assertFeatureOn('forms')).toThrowError(expect.objectContaining({ code: 'UNAVAILABLE', key: 'settings.errors.featurePaused' }))
    expect(featureState('payments')).toBe('on')
  })

  it('says off before paused when a feature is both', () => {
    setFeatureSwitch(['forms'], ['forms'])
    expect(featureState('forms')).toBe('off')
    expect(pausedFeatures()).toEqual([])
    expect(() => assertFeatureOn('forms')).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }))
  })

  it('refuses a plugin’s call into the capability of a feature that is off, with NOT_FOUND', async () => {
    registerCapability({ name: 'realtime', feature: 'realtime', allowedFor: 'both', params: z.strictObject({}), lines: () => [], canBeOptional: true, available: () => true })
    const ctx = { actor: { id: 'p', role: 'plugin', name: 'shop' } } as unknown as ServiceContext
    setFeatureSwitch(['realtime'])
    await expect(requireCapability(ctx, 'realtime')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // Paused: the same refusal, but try again later.
    setFeatureSwitch([], ['realtime'])
    await expect(requireCapability(ctx, 'realtime')).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  })
})
