import { describe, expect, it } from 'vitest'
import { canonicalJson, stableJson } from '../../kernel/canonical-json.ts'

/** The copies `stableJson` replaced (entry-rows.ts, import.ts, editorial's texts.ts), kept here to prove the bytes did not change. */
function oldStable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(oldStable).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${oldStable((value as Record<string, unknown>)[key])}`).join(',')}}`
  return JSON.stringify(value ?? null)
}

const sample = {
  title: 'Hello',
  zebra: [3, { y: 1, x: [{ b: null, a: undefined }, 'text'] }, undefined, null],
  Alpha: { nested: { z: true, a: false }, empty: {}, none: [] },
  10: 'ten',
  2: 'two',
  é: 'accent',
  emoji: String.fromCodePoint(0x1F600),
  missing: undefined,
  number: 1.5,
  quote: 'a "quoted" ' + String.fromCharCode(92) + ' value' + String.fromCharCode(10)
}

describe('stableJson', () => {
  it('sorts keys at every level, by code unit', () => {
    expect(stableJson({ b: 1, a: { d: [2, { f: 1, e: 0 }], c: null } })).toBe('{"a":{"c":null,"d":[2,{"e":0,"f":1}]},"b":1}')
    expect(stableJson({ b: 1, a: 1, B: 1, é: 1, z: 1 })).toBe('{"B":1,"a":1,"b":1,"z":1,"é":1}')
    expect(stableJson({ a: 1, b: 2 })).toBe(stableJson({ b: 2, a: 1 }))
  })

  it('keeps arrays in order and walks the objects inside them', () => {
    expect(stableJson([{ b: 1, a: 2 }, [{ d: 1, c: 2 }], 'x'])).toBe('[{"a":2,"b":1},[{"c":2,"d":1}],"x"]')
  })

  it('writes undefined as null, in an object, an array and on its own', () => {
    expect(stableJson({ a: undefined, b: [undefined, 1] })).toBe('{"a":null,"b":[null,1]}')
    expect(stableJson(undefined)).toBe('null')
    expect(stableJson(null)).toBe('null')
    expect(stableJson({ a: undefined })).toBe(stableJson({ a: null }))
  })

  it('writes the same bytes as the copies it replaced', () => {
    for (const value of [sample, [sample, sample.zebra], 'text', 7, true, null, undefined, {}, []]) expect(stableJson(value)).toBe(oldStable(value))
  })
})

describe('canonicalJson', () => {
  it('drops members that are undefined, which stableJson writes as null', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}')
    expect(stableJson({ a: 1, b: undefined })).toBe('{"a":1,"b":null}')
  })

  it('sorts keys like stableJson when nothing is undefined', () => {
    const plain = { b: [{ y: 1, x: 2 }], a: { d: null, c: 'x' } }
    expect(canonicalJson(plain)).toBe(stableJson(plain))
  })
})
