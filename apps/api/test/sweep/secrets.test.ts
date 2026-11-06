import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { LoadedPlugins } from '@shadestack/core/plugins'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../src/bootstrap/app'
import { createRuntime } from '../../src/bootstrap/runtime'
import { loadConfig } from '../../src/config'

/*
 * Secrets never leave the server through the API: no request reaches a file outside the folders it serves (the
 * admin's built files, local uploads), however the path is written, and an unexpected error says nothing about its
 * cause. A `.env` sits next to both folders, as it would next to a checkout.
 */
const SECRET = 'APP_SECRET=never-served-0123456789abcdefghijklmnopqrstuvwxyz'
let base: string

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'shade-secrets-'))
  mkdirSync(join(base, 'admin', '_nuxt'), { recursive: true })
  writeFileSync(join(base, 'admin', 'index.html'), '<!DOCTYPE html><html><head></head><body>admin</body></html>')
  mkdirSync(join(base, 'uploads', 'media'), { recursive: true })
  writeFileSync(join(base, 'uploads', 'media', 'photo.png'), 'a stored file')
  writeFileSync(join(base, '.env'), SECRET)
  // A file the uploads would serve by its extension, but outside their folder.
  writeFileSync(join(base, 'secret.png'), SECRET)
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

// postgres.js connects lazily: none of these requests touches the database.
function app() {
  const runtime = createRuntime(loadConfig({
    DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test',
    APP_SECRET: 'x'.repeat(32),
    REDIS_URL: 'redis://:test@127.0.0.1:1',
    ADMIN_DIST: join(base, 'admin'),
    STORAGE_DRIVER: 'local',
    STORAGE_LOCAL_ROOT: join(base, 'uploads')
  }))
  return Object.assign(runtime, { siteOrigin: async () => 'https://www.example.test', adminFrames: async () => [] })
}

/** Ways to write "a folder or two up, then the file": plain, encoded, double-encoded, with backslashes (Windows). */
const escapes = (file: string) => ['../', '../../', '..%2f', '..%2F..%2F', '%2e%2e/', '%2e%2e%2f', '..%5c', '..%5C..%5C',
  '%252e%252e%252f', '....//', '..;/', '', 'media/../../', 'media/..%2f..%2f', 'media/..%5c..%5c'].map(up => `${up}${file}`)

describe('files outside what the API serves', () => {
  it('never come back from the admin’s file server', async () => {
    const api = createApp(app())
    for (const escape of escapes('.env')) {
      const response = await api.request(`/${escape}`)
      expect(await response.text(), escape).not.toContain('never-served')
    }
    // The admin itself is still served.
    expect(await (await api.request('/')).text()).toContain('admin')
  })

  it('never come back from the uploads', async () => {
    const api = createApp(app())
    for (const escape of [...escapes('.env'), ...escapes('secret.png')]) {
      const response = await api.request(`/uploads/${escape}`)
      expect(await response.text(), escape).not.toContain('never-served')
    }
    expect(await (await api.request('/uploads/media/photo.png')).text()).toBe('a stored file')
  })
})

describe('an unexpected error', () => {
  it('answers a bare 500: no message, no stack, nothing of the configuration', async () => {
    const runtime = app()
    // Something deep inside fails with details that must stay in the log.
    const failing = async (): Promise<LoadedPlugins> => {
      throw new Error(`database password is ${SECRET}`)
    }
    Object.assign(runtime, { plugins: failing })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const response = await createApp(runtime).request('/api/plugins/some-plugin/anything')
      expect(response.status).toBe(500)
      const body = await response.text()
      expect(JSON.parse(body)).toEqual({ error: { code: 'INTERNAL', message: 'Internal server error', key: 'common.errors.internal' } })
      expect(body).not.toContain('never-served')
      expect(body).not.toContain('x'.repeat(32))
    } finally {
      error.mockRestore()
    }
  })
})
