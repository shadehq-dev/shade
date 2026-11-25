import { afterEach, describe, expect, it, vi } from 'vitest'
import { pnpm, pnpmCommand } from '../../scripts/pnpm.mjs'

afterEach(() => vi.unstubAllEnvs())

describe('the pnpm the scripts run', () => {
  it('runs the one that runs the script, with Node when it is a script file', () => {
    vi.stubEnv('npm_execpath', '/home/me/.local/pnpm/pnpm.mjs')
    expect(pnpmCommand(['test'])).toEqual({ command: process.execPath, args: ['/home/me/.local/pnpm/pnpm.mjs', 'test'] })
  })

  it('runs its own executable as it is', () => {
    vi.stubEnv('npm_execpath', '/usr/local/bin/pnpm')
    expect(pnpmCommand(['test'])).toEqual({ command: '/usr/local/bin/pnpm', args: ['test'] })
  })

  it('takes the one on the path when the script is not run by pnpm', () => {
    vi.stubEnv('npm_execpath', '/usr/lib/node_modules/npm/bin/npm-cli.js')
    expect(pnpmCommand(['test'])).toEqual({ command: 'pnpm', args: ['test'], shell: process.platform === 'win32' })
    vi.stubEnv('npm_execpath', '')
    expect(pnpmCommand(['test'])).toEqual({ command: 'pnpm', args: ['test'], shell: process.platform === 'win32' })
  })

  it('runs it and gives spawn its options', () => {
    const result = pnpm(['--version'], { encoding: 'utf8' })
    expect(result.status).toBe(0)
    expect(String(result.stdout)).toMatch(/^\d+\.\d+\.\d+/)
  })
})
