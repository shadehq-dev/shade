import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createLocalFiles, resolveKey } from '../../../../../../modules/media/media/server/files/local.ts'

describe('resolveKey', () => {
  const root = path.resolve('/data/uploads')

  it('maps safe keys inside the root', () => {
    expect(resolveKey(root, 'media/2026/10/abc.webp')).toBe(path.join(root, 'media', '2026', '10', 'abc.webp'))
  })

  it.each([
    '../x', 'a/../../x', '/etc/passwd', 'a\\..\\x', 'C:/Windows/x', 'a//b', './x', 'a/./b', '', 'x\0.png'
  ])('refuses %j', (key) => {
    expect(() => resolveKey(root, key)).toThrow('Invalid storage key')
  })

  it('does not URL-decode keys', () => {
    // `%2e%2e` is a literal folder name here, not `..`: it stays inside the root.
    expect(resolveKey(root, '%2e%2e/x')).toBe(path.join(root, '%2e%2e', 'x'))
  })
})

describe('createLocalFiles', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'shade-storage-'))
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('writes, reads, checks and deletes files, tidying empty folders', async () => {
    const storage = createLocalFiles({ root, publicBaseUrl: 'https://admin.example.com/uploads/' })
    const key = 'media/2026/10/a b.png'
    await storage.put(key, new Uint8Array([1, 2, 3]))
    expect(await storage.exists(key)).toBe(true)
    expect(await storage.get(key)).toEqual(new Uint8Array([1, 2, 3]))
    expect(storage.url(key)).toBe('https://admin.example.com/uploads/media/2026/10/a%20b.png')
    // No temp files left behind.
    expect(await readdir(path.join(root, 'media', '2026', '10'))).toEqual(['a b.png'])

    await storage.delete(key)
    await storage.delete(key)
    expect(await storage.exists(key)).toBe(false)
    expect(await storage.get(key)).toBeNull()
    expect(await readdir(root)).toEqual([])
  })

  it('refuses unsafe keys on every method', async () => {
    const storage = createLocalFiles({ root, publicBaseUrl: 'https://admin.example.com/uploads' })
    await expect(storage.put('../escape.png', new Uint8Array([1]))).rejects.toThrow('Invalid storage key')
    await expect(storage.get('../escape.png')).rejects.toThrow('Invalid storage key')
    expect(() => storage.url('/etc/passwd')).toThrow('Invalid storage key')
  })
})
