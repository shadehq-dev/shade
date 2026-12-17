import { describe, expect, it } from 'vitest'
import { customerCountry } from '../../../../modules/business/locations/shared/evidence.ts'

describe('where a customer of digital services is (decision 0002 points 21.3 and 21.6)', () => {
  it('settles the country when two kinds of evidence agree', () => {
    expect(customerCountry([{ kind: 'billing-address', country: 'NL' }, { kind: 'ip-address', country: 'NL' }]))
      .toEqual({ country: 'NL', agreeing: ['billing-address', 'ip-address'], contradicted: false })
  })

  it('does not settle it on one kind of evidence, twice or alone', () => {
    expect(customerCountry([{ kind: 'billing-address', country: 'NL' }]).country).toBeNull()
    expect(customerCountry([{ kind: 'billing-address', country: 'NL' }, { kind: 'billing-address', country: 'NL' }]).country).toBeNull()
  })

  it('does not settle it when the evidence contradicts itself', () => {
    expect(customerCountry([{ kind: 'billing-address', country: 'NL' }, { kind: 'ip-address', country: 'DE' }]))
      .toEqual({ country: null, agreeing: [], contradicted: true })
    // Two countries with two kinds each: neither wins.
    expect(customerCountry([{ kind: 'billing-address', country: 'NL' }, { kind: 'bank', country: 'NL' }, { kind: 'ip-address', country: 'DE' }, { kind: 'sim-card', country: 'DE' }]).country).toBeNull()
  })

  it('settles it on two agreeing kinds, and says a third piece points elsewhere', () => {
    expect(customerCountry([{ kind: 'billing-address', country: 'BE' }, { kind: 'bank', country: 'BE' }, { kind: 'ip-address', country: 'FR' }]))
      .toEqual({ country: 'BE', agreeing: ['bank', 'billing-address'], contradicted: true })
  })

  it('counts a piece that says nothing, or no known country, as nothing', () => {
    expect(customerCountry([{ kind: 'billing-address', country: 'NL' }, { kind: 'ip-address', country: null }]))
      .toEqual({ country: null, agreeing: [], contradicted: false })
    expect(customerCountry([{ kind: 'billing-address', country: 'XX' }, { kind: 'ip-address', country: 'XX' }]).country).toBeNull()
  })
})
