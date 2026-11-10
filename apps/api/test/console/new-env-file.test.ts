import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { envFileProblem } from '../../src/env-file.ts'
import { main } from '../../src/console/new-env-file.ts'

const scratch = mkdtempSync(join(tmpdir(), 'shade-env-new-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

describe('new-env-file (a new env file for a self-hosted server)', () => {
  it('writes the variables to fill in, with a new APP_SECRET, readable by its owner only', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      const file = join(scratch, 'etc', 'shade.env')
      expect(main([file, '--url', 'https://admin.example.org/'])).toBe(0)
      const values = parseEnv(readFileSync(file, 'utf8'))
      expect(values).toMatchObject({ SHADE_API_URL: 'https://admin.example.org', SHADE_API_ROLE: 'all', STORAGE_DRIVER: 'local' })
      expect(values.APP_SECRET!.length).toBeGreaterThanOrEqual(32)
      expect(values.DATABASE_URL).toMatch(/^postgres:\/\//)
      expect(values.REDIS_URL).toMatch(/^redis:\/\/:[^@]+@/)
      // The API accepts it as its SHADE_ENV_FILE (on Windows the mode bits are not checked).
      const stat = statSync(file)
      expect(envFileProblem(file, { isFile: stat.isFile(), mode: stat.mode })).toBeNull()

      // Two runs, two secrets; and an existing file is never overwritten.
      const other = join(scratch, 'other.env')
      expect(main([other])).toBe(0)
      expect(parseEnv(readFileSync(other, 'utf8')).APP_SECRET).not.toBe(values.APP_SECRET)
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        expect(main([file])).toBe(1)
        expect(error.mock.calls[0]![0]).toMatch(/exists already: SHADE never overwrites an env file/)
        expect(parseEnv(readFileSync(file, 'utf8')).APP_SECRET).toBe(values.APP_SECRET)
        expect(main([])).toBe(1)
      } finally {
        error.mockRestore()
      }
    } finally {
      info.mockRestore()
    }
  })
})
