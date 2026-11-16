import { describe, expect, it } from 'vitest'
import { makeChoice, readChoice, withdrawnKeys } from '../../src/consent/store.ts'

const maps = { key: 'maps.embed', version: 'v1' }
const video = { key: 'videos.player', version: 'v1' }

describe('the stored consent choice (decision 0018 point 6)', () => {
  it('keeps a choice for the categories and versions it asked about', () => {
    const choice = makeChoice([maps, video], ['videos.player', 'other.thing'], new Date('2026-11-16T10:00:00Z'))
    expect(choice).toEqual({ asked: { 'maps.embed': 'v1', 'videos.player': 'v1' }, granted: ['videos.player'], at: '2026-11-16T10:00:00.000Z' })
    expect(readChoice(JSON.stringify(choice), [maps, video])).toEqual(choice)
  })

  it('asks again for a new category, or one whose version changed', () => {
    const choice = JSON.stringify(makeChoice([maps], ['maps.embed']))
    expect(readChoice(choice, [maps, video])).toBeNull()
    expect(readChoice(choice, [{ ...maps, version: 'v2' }])).toBeNull()
  })

  it('drops grants for categories that are gone, and ignores broken or earlier data', () => {
    const choice = JSON.stringify(makeChoice([maps, video], ['maps.embed', 'videos.player']))
    expect(readChoice(choice, [maps])?.granted).toEqual(['maps.embed'])
    for (const raw of [null, '', '{', '[]', '{"asked":["maps.embed"],"granted":[],"at":"x"}', '{"asked":{"maps.embed":"v1"},"granted":"maps.embed","at":"x"}']) expect(readChoice(raw, [maps]), String(raw)).toBeNull()
  })

  it('says which categories were taken back', () => {
    const before = makeChoice([maps, video], ['maps.embed', 'videos.player'])
    expect(withdrawnKeys(before, makeChoice([maps, video], ['videos.player']))).toEqual(['maps.embed'])
    expect(withdrawnKeys(null, makeChoice([maps], []))).toEqual([])
    expect(withdrawnKeys(before, makeChoice([maps, video], ['maps.embed', 'videos.player']))).toEqual([])
  })
})
