import { expect, vi } from 'vitest'
import { loadConfig } from '../../src/config.ts'

/** What loadConfig prints before it exits, for an environment it refuses. */
export function refusal(env: NodeJS.ProcessEnv): string[] {
  const errors: string[] = []
  const error = vi.spyOn(console, 'error').mockImplementation((message: string) => void errors.push(message))
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('exit')
  })
  try {
    expect(() => loadConfig(env)).toThrow('exit')
    return errors
  } finally {
    error.mockRestore()
    exit.mockRestore()
  }
}
