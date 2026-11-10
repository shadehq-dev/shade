import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { envFileProblem, readEnvFiles, servedFolderProblem } from '../src/env-file.ts'

const scratch = mkdtempSync(join(tmpdir(), 'shade-env-file-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

describe('SHADE_ENV_FILE', () => {
  const file = (mode: number) => ({ isFile: true, mode: 0o100000 | mode })

  it('must be a file that only its owner (and group, reading) can use, on Linux and macOS', () => {
    expect(envFileProblem('/etc/shade/shade.env', file(0o600), 'linux')).toBeNull()
    expect(envFileProblem('/etc/shade/shade.env', file(0o640), 'linux')).toBeNull()
    expect(envFileProblem('/etc/shade/shade.env', file(0o400), 'darwin')).toBeNull()
    expect(envFileProblem('/etc/shade/shade.env', file(0o644), 'linux')).toMatch(/read or changed by every user of the server \(mode 644\): run chmod 600/)
    expect(envFileProblem('/etc/shade/shade.env', file(0o602), 'linux')).toMatch(/every user/)
    expect(envFileProblem('/etc/shade/shade.env', file(0o660), 'linux')).toMatch(/changed by its group \(mode 660\)/)
    expect(envFileProblem('/etc/shade/shade.env', null, 'linux')).toMatch(/does not exist/)
    expect(envFileProblem('/etc/shade', { isFile: false, mode: 0o40755 }, 'linux')).toMatch(/is not a file/)
    // Windows has no such bits: the file's access rules are the host's to set.
    expect(envFileProblem('C:\\shade\\shade.env', file(0o666), 'win32')).toBeNull()
  })

  it('may not lie in a folder SHADE serves', () => {
    const served = ['/app/admin', '/app/data/uploads', '/app/data/plugin-packages']
    expect(servedFolderProblem('/app/data/uploads/shade.env', served)).toMatch(/is inside \/app\/data\/uploads, which SHADE serves/)
    expect(servedFolderProblem('/app/admin/sub/.env', served)).toMatch(/inside \/app\/admin/)
    expect(servedFolderProblem('/etc/shade/shade.env', served)).toBeNull()
    expect(servedFolderProblem('/app/data/shade.env', served)).toBeNull()
    expect(servedFolderProblem('/app/data/uploads-old/shade.env', served)).toBeNull()
  })

  it('fills what the environment does not set; what is set wins', () => {
    const path = join(scratch, 'shade.env')
    writeFileSync(path, 'DATABASE_URL=postgres://from-file\nSHADE_API_URL=https://admin.from-file.test\n# a comment\n')
    chmodSync(path, 0o600)
    const env: NodeJS.ProcessEnv = { NODE_ENV: 'production', SHADE_ENV_FILE: path, SHADE_API_URL: 'https://admin.from-env.test' }
    expect(readEnvFiles(env)).toBeNull()
    expect(env).toMatchObject({ DATABASE_URL: 'postgres://from-file', SHADE_API_URL: 'https://admin.from-env.test' })
    // In production nothing else is read: no development .env.
    expect(env.APP_SECRET).toBeUndefined()
  })

  it('stops the start when it is missing', () => {
    expect(readEnvFiles({ NODE_ENV: 'production', SHADE_ENV_FILE: join(scratch, 'missing.env') })).toMatch(/does not exist/)
  })

  it('stops the start when it lies in a served folder', () => {
    const uploads = join(scratch, 'uploads')
    mkdirSync(uploads, { recursive: true })
    const errors: string[] = []
    const error = vi.spyOn(console, 'error').mockImplementation((message: string) => void errors.push(message))
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit')
    })
    try {
      expect(() => loadConfig({ DATABASE_URL: 'postgres://x', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1', STORAGE_LOCAL_ROOT: uploads, SHADE_ENV_FILE: join(uploads, 'shade.env') })).toThrow('exit')
      expect(errors.join('\n')).toMatch(/which SHADE serves: keep it outside every served folder/)
    } finally {
      error.mockRestore()
      exit.mockRestore()
    }
  })
})
