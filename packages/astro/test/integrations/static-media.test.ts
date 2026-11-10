import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { copyMediaIntoBuild } from '../../src/integrations/static-media.ts'

const BASE = 'https://admin.example.org/uploads'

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

    const result = await copyMediaIntoBuild({ outDir, mediaBaseUrl: `${BASE}/`, publicPath: '/media', siteUrl: 'https://example.org/', log: () => {}, fetch: fakeFetch() })
    expect(result.files).toBe(3)
    expect(requests.sort()).toEqual([`${BASE}/2026/a-480.webp`, `${BASE}/2026/a-960.webp`, `${BASE}/2026/a.jpg`])
    expect(await readFile(join(outDir, 'media', '2026', 'a.jpg'), 'utf8')).toBe(`image ${BASE}/2026/a.jpg`)
    expect(await readFile(join(outDir, 'index.html'), 'utf8')).toBe('<img src="/media/2026/a.jpg" srcset="/media/2026/a-480.webp 480w, /media/2026/a-960.webp 960w">')
    // Open Graph needs an absolute URL; everything else stays root-relative.
    expect(await readFile(join(outDir, 'en', 'index.html'), 'utf8')).toBe('<meta property="og:image" content="https://example.org/media/2026/a.jpg"><a href="https://elsewhere.nl/x.jpg">')
  })

  it('makes media URLs absolute in meta tags and structured data only', async () => {
    const page = [
      `<meta name="twitter:image" content="${BASE}/b.jpg">`,
      `<script type="application/ld+json">{"image":"${BASE}/b.jpg"}</script>`,
      `<img src="${BASE}/b.jpg">`
    ].join('')
    await writeFile(join(outDir, 'index.html'), page)
    await copyMediaIntoBuild({ outDir, mediaBaseUrl: BASE, publicPath: '/media', siteUrl: 'https://example.org', log: () => {}, fetch: fakeFetch() })
    expect(await readFile(join(outDir, 'index.html'), 'utf8')).toBe([
      '<meta name="twitter:image" content="https://example.org/media/b.jpg">',
      '<script type="application/ld+json">{"image":"https://example.org/media/b.jpg"}</script>',
      '<img src="/media/b.jpg">'
    ].join(''))
    // Without a site URL (no `site` in the Astro config) they stay root-relative, as before.
    await writeFile(join(outDir, 'index.html'), `<meta property="og:image" content="${BASE}/b.jpg">`)
    await copyMediaIntoBuild({ outDir, mediaBaseUrl: BASE, publicPath: '/media', log: () => {}, fetch: fakeFetch() })
    expect(await readFile(join(outDir, 'index.html'), 'utf8')).toBe('<meta property="og:image" content="/media/b.jpg">')
  })

  it('fails the build when a referenced file is missing', async () => {
    await writeFile(join(outDir, 'index.html'), `<img src="${BASE}/gone.jpg">`)
    await expect(copyMediaIntoBuild({ outDir, mediaBaseUrl: BASE, publicPath: '/media', log: () => {}, fetch: fakeFetch(['gone.jpg']) }))
      .rejects.toThrow(/Media not found/)
  })

  it('copies files kept from an earlier build instead of downloading them again', async () => {
    const cacheDir = join(outDir, '..', `${outDir.split(/[\\/]/).pop()}-cache`)
    try {
      await writeFile(join(outDir, 'index.html'), `<img src="${BASE}/2026/a.jpg"><img src="${BASE}/2026/b.jpg">`)
      await copyMediaIntoBuild({ outDir, mediaBaseUrl: BASE, publicPath: '/media', cacheDir, log: () => {}, fetch: fakeFetch() })
      expect(requests).toHaveLength(2)
      expect(await readFile(join(cacheDir, '2026', 'a.jpg'), 'utf8')).toBe(`image ${BASE}/2026/a.jpg`)

      // The next build starts from an empty output folder, as Astro's does.
      await rm(join(outDir, 'media'), { recursive: true })
      await writeFile(join(outDir, 'index.html'), `<img src="${BASE}/2026/a.jpg"><img src="${BASE}/2026/c.jpg">`)
      requests = []
      await copyMediaIntoBuild({ outDir, mediaBaseUrl: BASE, publicPath: '/media', cacheDir, log: () => {}, fetch: fakeFetch() })
      expect(requests).toEqual([`${BASE}/2026/c.jpg`])
      expect(await readFile(join(outDir, 'media', '2026', 'a.jpg'), 'utf8')).toBe(`image ${BASE}/2026/a.jpg`)
    } finally {
      await rm(cacheDir, { recursive: true, force: true })
    }
  })
})
