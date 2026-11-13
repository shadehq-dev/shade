import * as z from 'zod'
import { describe, expect, it } from 'vitest'
import { conflict, notFound, parseInput, ShadeError, validation } from '../../kernel/errors.ts'

describe('errors by key (decision 0004 point 19)', () => {
  it('carry a key and values beside the English sentence, which stays for the log and other clients', () => {
    const error = conflict({ key: 'team.errors.roleTaken', params: { key: 'blog' } }, 'A role "blog" already exists')
    expect(error).toMatchObject({ code: 'CONFLICT', message: 'A role "blog" already exists', key: 'team.errors.roleTaken', params: { key: 'blog' } })
    expect(notFound('Gone')).toMatchObject({ code: 'NOT_FOUND', message: 'Gone', key: undefined, params: undefined })
    expect(notFound()).toMatchObject({ message: 'Not found' })
  })

  it('keep a validation\'s issues either way', () => {
    const issues = [{ path: 'days', message: 'At least 30', key: 'retention.errors.atLeastDays', params: { days: 30 } }]
    expect(validation({ key: 'retention.errors.tooShort' }, 'Too short', issues)).toMatchObject({ code: 'VALIDATION', message: 'Too short', key: 'retention.errors.tooShort', issues })
    expect(validation('Too short', issues)).toMatchObject({ message: 'Too short', key: undefined, issues })
    expect(validation()).toMatchObject({ message: 'Invalid input', issues: undefined })
  })
})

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
