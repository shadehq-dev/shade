import { describe, expect, it } from 'vitest'
import { commandLine, quote } from '../../scripts/locked.mjs'

describe('the command a locked check runs', () => {
  it('runs one argument as the command line it is', () => {
    expect(commandLine(['eslint . && node scripts/installed-module-names.mjs'])).toBe('eslint . && node scripts/installed-module-names.mjs')
  })

  it('quotes again what pnpm passed as separate arguments', () => {
    expect(commandLine(['vitest', 'run', 'test/scripts/e2e-lock.test.ts', '-t', 'is taken when free'])).toBe('vitest run test/scripts/e2e-lock.test.ts -t "is taken when free"')
    expect(quote('C:\\wt\\a.test.ts')).toBe('C:\\wt\\a.test.ts')
    expect(quote('say "hi"')).toBe('"say \\"hi\\""')
    expect(quote('a&b')).toBe('"a&b"')
  })
})
