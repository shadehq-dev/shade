import { describe, expect, it } from 'vitest'
import { makeChoice, readChoice } from '../../src/site/consent-store.ts'

const keys = ['maps.embed', 'video.youtube']

describe('consent store', () => {
  it('keeps a choice and grants only what was asked about', () => {
    const choice = makeChoice(keys, ['video.youtube', 'other.thing'], new Date('2026-10-12T10:00:00Z'))
    expect(choice).toEqual({ asked: ['maps.embed', 'video.youtube'], granted: ['video.youtube'], at: '2026-10-12T10:00:00.000Z' })
    expect(readChoice(JSON.stringify(choice), keys)).toEqual(choice)
  })

  it('asks again when a category is new, and ignores missing or broken data', () => {
    const choice = makeChoice(['maps.embed'], ['maps.embed'])
    expect(readChoice(JSON.stringify(choice), keys)).toBeNull()
    expect(readChoice(null, keys)).toBeNull()
    expect(readChoice('not json', keys)).toBeNull()
    expect(readChoice(JSON.stringify({ asked: keys }), keys)).toBeNull()
  })

  it('drops grants for categories that are gone', () => {
    const choice = makeChoice(keys, keys)
    expect(readChoice(JSON.stringify(choice), ['maps.embed'])?.granted).toEqual(['maps.embed'])
  })
})
