import { BINARY_OPERATORS, type Expression } from '../../src/ast.ts'
import { FUNCTIONS } from '../../src/functions.ts'

// Helpers for the package's tests: a seeded random source and random expressions, so a failing case can be replayed.

/** A random number source from a seed (mulberry32): the same seed gives the same numbers. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6D2B79F5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export const pick = <T>(random: () => number, items: readonly T[]): T => items[Math.floor(random() * items.length)]!

const ROOTS = ['entry', 'site', 'visitor', 'props', 'state', 'item', 'product', 'position', '_x', 'event']
const KEYS = ['title', 'name', 'price', 'items', 'open', 'length', 'id', 'null', 'true', 'a1', 'B_c']
const NUMBERS = [0, 1, 2, -1, 2.5, -3.75, 1e21, 1e-7, 123456789, -0.5, 0.1, 42]
const TEXTS = ['', 'Hello', 'it\'s', 'say "hi"', 'back\\slash', 'line\nbreak', 'tab\t', '\u2028', 'é ü ß', '😀', '{{ x }}', '</script>', '${x}', '`x`', '\u0000']

/** A random, well-formed, canonical expression at most `depth` levels deep. */
export function randomExpression(random: () => number, depth: number): Expression {
  const leaf = (): Expression => {
    switch (Math.floor(random() * 4)) {
      case 0: return { type: 'literal', value: pick(random, NUMBERS) }
      case 1: return { type: 'literal', value: pick(random, TEXTS) }
      case 2: return { type: 'literal', value: pick(random, [true, false, null]) }
      default: return { type: 'path', root: pick(random, ROOTS), keys: Array.from({ length: Math.floor(random() * 3) }, () => pick(random, KEYS)) }
    }
  }
  if (depth <= 0 || random() < 0.25) return leaf()
  const next = () => randomExpression(random, depth - 1)
  switch (Math.floor(random() * 6)) {
    case 0: {
      const operand = next()
      const operator = pick(random, ['!', '-'] as const)
      // A minus before a number is a negative literal, not a unary node.
      if (operator === '-' && operand.type === 'literal' && typeof operand.value === 'number') return { type: 'unary', operator: '!', operand }
      return { type: 'unary', operator, operand }
    }
    case 1:
    case 2: return { type: 'binary', operator: pick(random, BINARY_OPERATORS), left: next(), right: next() }
    case 3: return { type: 'conditional', test: next(), then: next(), else: next() }
    case 4: return { type: 'call', name: pick(random, [...FUNCTIONS.keys(), 'unknownFn']), args: Array.from({ length: Math.floor(random() * 3) }, next) }
    default: {
      const object = next()
      if (object.type === 'path' || object.type === 'literal' || object.type === 'member') return object
      return { type: 'member', object, keys: [pick(random, KEYS)] }
    }
  }
}
