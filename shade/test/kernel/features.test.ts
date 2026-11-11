import { afterEach, describe, expect, it } from 'vitest'
import * as z from 'zod'
import type { ServiceContext } from '../../kernel/context.ts'
import { defineFeature } from '../../kernel/feature.ts'
import { assertFeatureOn, isFeatureOn, isOptionalFeature, knownFeatures, offFeatures, optionalFeatures, registerFeatures, setFeatureSwitch } from '../../kernel/features.ts'
import { registerCapability, requireCapability } from '../../kernel/plugins/capabilities/index.ts'

/* The kernel's feature switch (decision 0032, point 5): what is optional, what is off, and what a plugin's call meets. */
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

  it('refuses a plugin’s call into the capability of a feature that is off, with NOT_FOUND', async () => {
    registerCapability({ name: 'live', feature: 'live', allowedFor: 'both', params: z.strictObject({}), lines: () => [], canBeOptional: true, available: () => true })
    const ctx = { actor: { id: 'p', role: 'plugin', name: 'shop' } } as unknown as ServiceContext
    setFeatureSwitch(['live'])
    await expect(requireCapability(ctx, 'live')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
