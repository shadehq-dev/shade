import { describe, expect, it } from 'vitest'
import * as z from 'zod'
import { contributionsAmong, contributionShapeProblems, MAX_CONTRIBUTION_BYTES } from '../../../kernel/plugins/contributions.ts'
import type { ShadePlugin } from '../../../kernel/plugins/define.ts'

const plugin = (name: string, extra: Partial<ShadePlugin> = {}): ShadePlugin => ({ name, version: '1.0.0', ...extra }) as ShadePlugin

const Starter = z.strictObject({ name: z.string().regex(/^[a-z-]+$/), label: z.string() })
const website = plugin('website', { accepts: { starters: z.array(Starter) } })

describe('contributions (decision 0009)', () => {
  it('hands a receiver what other plugins give it under a key it accepts, parsed by its schema, in the plugins\' order', () => {
    const shop = plugin('shop', { contributes: { website: { starters: [{ name: 'cart', label: 'Cart' }] } } })
    const booking = plugin('booking', { contributes: { website: { starters: [{ name: 'booking', label: 'Booking' }] }, other: { things: [1] } } })
    expect(contributionsAmong([website, shop, booking], 'website', 'starters')).toEqual({
      contributions: [{ plugin: 'shop', value: [{ name: 'cart', label: 'Cart' }] }, { plugin: 'booking', value: [{ name: 'booking', label: 'Booking' }] }],
      issues: []
    })
    // Nothing for a key the receiver doesn't accept, or a receiver that isn't there: a contribution is never a requirement.
    expect(contributionsAmong([website, shop], 'website', 'widgets').contributions).toEqual([])
    expect(contributionsAmong([shop, booking], 'website', 'starters').contributions).toEqual([])
  })

  it('leaves out what doesn\'t fit the receiver\'s schema, saying why, and keeps the rest', () => {
    const odd = plugin('odd', { contributes: { website: { starters: [{ name: 'Bad Name', label: 'x', extra: true }] } } })
    const fine = plugin('fine', { contributes: { website: { starters: [{ name: 'ok', label: 'Ok' }] } } })
    const { contributions, issues } = contributionsAmong([website, odd, fine], 'website', 'starters')
    expect(contributions.map(contribution => contribution.plugin)).toEqual(['fine'])
    expect(issues).toEqual([{ plugin: 'odd', key: 'starters', problem: expect.stringMatching(/0\.name/) }])
  })

  it('checks a manifest\'s contributions on their own: plain JSON under plugin names and keys, within the size limit', () => {
    expect(contributionShapeProblems(plugin('shop', { contributes: { website: { starters: [] } } }))).toEqual([])
    expect(contributionShapeProblems(plugin('shop', { contributes: { 'Web Site': { starters: [] } } }))).toEqual([expect.stringMatching(/not a plugin name/)])
    expect(contributionShapeProblems(plugin('shop', { contributes: { shop: { starters: [] } } }))).toEqual([expect.stringMatching(/not to itself/)])
    expect(contributionShapeProblems(plugin('shop', { contributes: { website: { 'star ters': [] } } }))).toEqual([expect.stringMatching(/key "star ters"/)])
    expect(contributionShapeProblems(plugin('shop', { contributes: { website: { starters: [() => null] } } }))).toEqual([expect.stringMatching(/plain JSON/)])
    expect(contributionShapeProblems(plugin('shop', { contributes: { website: { starters: [new Date()] } } }))).toEqual([expect.stringMatching(/plain JSON/)])
    expect(contributionShapeProblems(plugin('shop', { contributes: { website: [] } as never }))).toEqual([expect.stringMatching(/must be \{ <key>: data \}/)])
    const big = 'x'.repeat(MAX_CONTRIBUTION_BYTES)
    expect(contributionShapeProblems(plugin('shop', { contributes: { website: { starters: [big] } } }))).toEqual([expect.stringMatching(/more than 256 KB/)])
  })

  it('takes schemas for what a plugin accepts, from trusted plugins only', () => {
    expect(contributionShapeProblems(website)).toEqual([])
    expect(contributionShapeProblems(plugin('website', { accepts: { starters: { parse: () => null } as never } }))).toEqual([expect.stringMatching(/must be a zod schema/)])
    expect(contributionShapeProblems(plugin('sandboxed', { sandbox: { entry: 'x' } as never, accepts: { starters: z.array(Starter) } }))).toEqual([expect.stringMatching(/only trusted plugins accept/)])
  })
})
