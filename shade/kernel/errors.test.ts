import * as z from 'zod'
import { describe, expect, it } from 'vitest'
import { parseInput, ShadeError } from './errors'

describe('parseInput', () => {
  const schema = z.object({ title: z.string().min(1), count: z.number().default(1) })

  it('returns parsed output with defaults', () => {
    expect(parseInput(schema, { title: 'Hi' })).toEqual({ title: 'Hi', count: 1 })
  })

  it('throws a VALIDATION ShadeError with flattened issues', () => {
    try {
      parseInput(schema, { title: '' })
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(ShadeError)
      expect((error as ShadeError).code).toBe('VALIDATION')
      expect((error as ShadeError).issues?.[0]?.path).toBe('title')
    }
  })
})
