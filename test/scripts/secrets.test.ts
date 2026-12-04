import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createModuleRepository } from '../../shade/module-sdk/tools/template.ts'

/*
 * `.env` files hold the secrets in development; in production the platform passes them as variables. Either way they
 * never reach the repository or an image, wherever they sit in it.
 */
const root = fileURLToPath(new URL('../..', import.meta.url))
const ENV_FILES = ['.env', '.env.local', '.env.production', 'apps/api/.env', 'apps/admin/.env', 'shade/.env', 'e2e/.env']

describe('.env files', () => {
  it('are never committed', () => {
    const ignored = spawnSync('git', ['check-ignore', '--no-index', ...ENV_FILES], { cwd: root, encoding: 'utf8' })
    expect(ignored.stdout.trim().split(/\r?\n/).sort()).toEqual([...ENV_FILES].sort())
    // The example is committed: it documents every variable, without values.
    expect(spawnSync('git', ['check-ignore', '--no-index', '-q', '.env.example'], { cwd: root }).status).toBe(1)
  })

  it('never go into the API’s image, at any depth', () => {
    const patterns = readFileSync(`${root}.dockerignore`, 'utf8').split(/\r?\n/).map(line => line.trim())
    expect(patterns).toEqual(expect.arrayContaining(['**/.env', '**/.env.*', '!**/.env.example']))
  })

  it('are ignored by every new plugin repository', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'shade-template-'))
    try {
      createModuleRepository('greeter', join(scratch, 'greeter'))
      const gitignore = readFileSync(join(scratch, 'greeter', '.gitignore'), 'utf8').split(/\r?\n/)
      expect(gitignore).toEqual(expect.arrayContaining(['.env', '.env.*', '!.env.example']))
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })
})
