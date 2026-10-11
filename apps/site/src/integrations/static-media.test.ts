import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { copyMediaIntoBuild } from './static-media'

const BASE = 'https://cms.example.org/uploads'

describe('copyMediaIntoBuild', () => {
  let outDir: string
  let requests: string[]

  beforeEach(async () => {
    outDir = await mkdtemp(join(tmpdir(), 'shade-site-'))
    requests = []
  })
  afterEach(async () => {
    await rm(outDir, { recursive: true, force: true })
  })

  const fakeFetch = (missing: string[] = []) => (async (url: string | URL) => {
    requests.push(String(url))
    if (missing.some(key => String(url).endsWith(key))) return new Response(null, { status: 404 })
    return new Response(new TextEncoder().encode(`image ${String(url)}`))
  }) as typeof fetch

  it('copies every referenced file once and rewrites the references', async () => {
    await mkdir(join(outDir, 'en'))
    await writeFile(join(outDir, 'index.html'), `<img src="${BASE}/2026/a.jpg" srcset="${BASE}/2026/a-480.webp 480w, ${BASE}/2026/a-960.webp 960w">`)
    await writeFile(join(outDir, 'en', 'index.html'), `<meta property="og:image" content="${BASE}/2026/a.jpg"><a href="https://elsewhere.nl/x.jpg">`)

    const result = await copyMediaIntoBuild({ outDir, mediaBaseUrl: `${BASE}/`, publicPath: '/media', log: () => {}, fetch: fakeFetch() })
    expect(result.files).toBe(3)
    expect(requests.sort()).toEqual([`${BASE}/2026/a-480.webp`, `${BASE}/2026/a-960.webp`, `${BASE}/2026/a.jpg`])
    expect(await readFile(join(outDir, 'media', '2026', 'a.jpg'), 'utf8')).toBe(`image ${BASE}/2026/a.jpg`)
    expect(await readFile(join(outDir, 'index.html'), 'utf8')).toBe('<img src="/media/2026/a.jpg" srcset="/media/2026/a-480.webp 480w, /media/2026/a-960.webp 960w">')
    expect(await readFile(join(outDir, 'en', 'index.html'), 'utf8')).toBe('<meta property="og:image" content="/media/2026/a.jpg"><a href="https://elsewhere.nl/x.jpg">')
  })

  it('fails the build when a referenced file is missing', async () => {
    await writeFile(join(outDir, 'index.html'), `<img src="${BASE}/gone.jpg">`)
    await expect(copyMediaIntoBuild({ outDir, mediaBaseUrl: BASE, publicPath: '/media', log: () => {}, fetch: fakeFetch(['gone.jpg']) }))
      .rejects.toThrow(/Media not found/)
  })
})
