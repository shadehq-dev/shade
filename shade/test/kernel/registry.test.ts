import { describe, expect, it } from 'vitest'
import { createRegistry } from '../../kernel/registry.ts'

describe('createRegistry (review kernel 11)', () => {
  it('replaces a name registered again by default, keeping its place in the order', () => {
    const registry = createRegistry<number>('number')
    registry.register('a', 1)
    registry.register('b', 2)
    registry.register('a', 3)
    expect(registry.names()).toEqual(['a', 'b'])
    expect(registry.values()).toEqual([3, 2])
    expect(registry.entries()).toEqual([['a', 3], ['b', 2]])
    expect(registry.get('a')).toBe(3)
  })

  it('refuses a name registered twice, naming what and which, and keeps the first', () => {
    const registry = createRegistry<number>('queue', 'refuse')
    registry.register('mail', 1)
    expect(() => registry.register('mail', 2)).toThrow('The queue mail is registered twice')
    expect(registry.get('mail')).toBe(1)
  })

  it('forgets one name or everything, after which a refusing registry takes the name again', () => {
    const registry = createRegistry<string>('check', 'refuse')
    registry.register('x', 'first')
    registry.register('y', 'second')
    registry.unregister('x')
    expect(registry.has('x')).toBe(false)
    expect(registry.get('x')).toBeUndefined()
    registry.register('x', 'again')
    expect(registry.names()).toEqual(['y', 'x'])
    registry.clear()
    expect(registry.names()).toEqual([])
    registry.register('y', 'third')
    expect(registry.values()).toEqual(['third'])
  })
})
