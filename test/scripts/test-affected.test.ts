import { describe, expect, it } from 'vitest'
import { affectedCommand, affectedOptions, ROOT_PACKAGE } from '../../scripts/test-affected.mjs'

describe('only what a branch changed (scripts/test-affected.mjs)', () => {
  it('runs the changed packages and their dependents, or the full run when the root changed', () => {
    expect(affectedCommand({ base: 'origin/main', script: 'test', rootChanged: false })).toEqual(['--filter', '...[origin/main]', 'test'])
    expect(affectedCommand({ base: 'HEAD~1', script: 'typecheck', rootChanged: false })).toEqual(['--filter', '...[HEAD~1]', 'typecheck'])
    expect(affectedCommand({ base: 'origin/main', script: 'test', rootChanged: true })).toEqual(['test'])
    expect(ROOT_PACKAGE).toBe('shade')
  })

  it('reads its arguments: test against origin/main unless told otherwise', () => {
    expect(affectedOptions([])).toEqual({ base: 'origin/main', script: 'test' })
    expect(affectedOptions(['typecheck', '--base', 'HEAD~2'])).toEqual({ base: 'HEAD~2', script: 'typecheck' })
    expect(() => affectedOptions(['--base'])).toThrow('--base needs a git ref')
    expect(() => affectedOptions(['--base', '--x'])).toThrow('--base needs a git ref')
    expect(() => affectedOptions(['lint'])).toThrow('Unknown argument lint')
  })
})
