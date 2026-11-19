import { describe, expect, it, vi } from 'vitest'
import { ShadeApiError } from '@shadestack/core/sdk'
import type { PublishedPage } from '@shadestack/render'
import { isPreviewPath, previewHeaders, previewPolicyFromEnv, readContentPreview, readPreview } from '../src/preview.ts'

const page = { id: 'p1', title: 'About' } as unknown as PublishedPage

describe('a frontend\'s preview route (decision 0017)', () => {
  it('reads the draft for a token, as SHADE\'s own site does', async () => {
    const preview = vi.fn(async () => page)
    expect(await readPreview({ preview }, 'signed')).toEqual({ page })
    expect(preview).toHaveBeenCalledWith('signed')
  })

  it('answers 400 without a token, never asking SHADE', async () => {
    const preview = vi.fn(async () => page)
    for (const token of [null, undefined, '', ['a', 'b']]) {
      expect(await readPreview({ preview }, token)).toEqual({ status: 400, message: 'Missing preview token' })
    }
    expect(preview).not.toHaveBeenCalled()
  })

  it('turns a token SHADE refuses (401) or a page that is gone (404) into the expiry message, with its status', async () => {
    for (const status of [401, 404]) {
      const preview = vi.fn(async () => {
        throw new ShadeApiError(status, 'no', 'UNAUTHORIZED')
      })
      expect(await readPreview({ preview }, 'old')).toEqual({ status, message: 'This preview link has expired. Open the preview again from the editor.' })
    }
  })

  it('lets any other failure through: SHADE away is not an expired link', async () => {
    const preview = vi.fn(async () => {
      throw new ShadeApiError(503, 'maintenance', 'UNAVAILABLE')
    })
    await expect(readPreview({ preview }, 'signed')).rejects.toThrow('maintenance')
  })

  it('reads a core preview (C14) the same way: 400 without a token, the expiry message for 401 and 404, other failures thrown', async () => {
    const shown = { kind: 'entry' as const, locale: null, entry: { id: 'e1' } as never }
    const preview = vi.fn(async () => shown)
    expect(await readContentPreview({ contentPreview: preview }, 'signed')).toEqual({ preview: shown })
    expect(await readContentPreview({ contentPreview: preview }, ['a'])).toEqual({ status: 400, message: 'Missing preview token' })
    expect(preview).toHaveBeenCalledTimes(1)
    for (const status of [401, 404]) {
      const refused = vi.fn(async () => {
        throw new ShadeApiError(status, 'no', 'UNAUTHORIZED')
      })
      expect(await readContentPreview({ contentPreview: refused }, 'old')).toEqual({ status, message: 'This preview link has expired. Open the preview again from the editor.' })
    }
    const away = vi.fn(async () => {
      throw new ShadeApiError(503, 'maintenance', 'UNAVAILABLE')
    })
    await expect(readContentPreview({ contentPreview: away }, 'signed')).rejects.toThrow('maintenance')
  })

  it('keeps the draft out of caches and search engines, and its address (with the token) from other sites', () => {
    expect(previewHeaders()).toEqual({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' })
  })

  it('gives the site\'s policy with the given scripts and styles, framed only by the admin', () => {
    const policy = previewPolicyFromEnv({ SHADE_API_URL: 'https://admin.example/api', SHADE_ACCOUNT_URL: 'https://example.org' }, { scripts: ['\'nonce-n\''], styles: ['\'nonce-n\''] })
    expect(policy).toContain('script-src \'self\' \'wasm-unsafe-eval\' \'nonce-n\';')
    expect(policy).toContain('style-src \'self\' \'nonce-n\';')
    expect(policy).toContain('connect-src \'self\' https://example.org;')
    expect(policy).toContain('img-src \'self\' data: https://admin.example;')
    expect(policy.endsWith('; frame-ancestors \'self\' https://admin.example')).toBe(true)
    expect(policy).not.toContain('unsafe-inline')
    expect(previewPolicyFromEnv({ SHADE_API_URL: 'https://admin.example', SHADE_MEDIA_BASE_URL: 'https://cdn.example/m' }, { scripts: [], styles: [] })).toContain('img-src \'self\' data: https://cdn.example;')
  })

  it('refuses to make a policy without SHADE\'s address', () => {
    expect(() => previewPolicyFromEnv({}, { scripts: [], styles: [] })).toThrow(/SHADE_API_URL/)
  })

  it('knows the preview route at /preview, with or without a trailing slash, under the site\'s base path', () => {
    expect(isPreviewPath('/preview')).toBe(true)
    expect(isPreviewPath('/preview/')).toBe(true)
    expect(isPreviewPath('/docs/preview', '/docs/')).toBe(true)
    expect(isPreviewPath('/preview', '/docs')).toBe(false)
    expect(isPreviewPath('/preview/canvas')).toBe(false)
    expect(isPreviewPath('/previews')).toBe(false)
  })
})
