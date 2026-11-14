import { afterEach, describe, expect, it, vi } from 'vitest'

type Hook = (html: { head: string[], body: string[], bodyAppend: string[] }, context: { event: { path: string }, streaming?: boolean }) => void

const setResponseHeader = vi.fn()
vi.mock('h3', () => ({
  getRequestURL: (event: { path: string }) => new URL(event.path, 'https://example.org'),
  setResponseHeader: (...args: unknown[]) => setResponseHeader(...args)
}))
vi.mock('nitropack/runtime', () => ({
  defineNitroPlugin: (plugin: unknown) => plugin,
  useRuntimeConfig: () => ({ app: { baseURL: '/docs/' } })
}))

/** The plugin's `render:html` hook, as Nitro would call it. */
async function renderHook(): Promise<Hook> {
  const { default: plugin } = await import('../../../src/runtime/server/preview-policy.ts') as unknown as { default: (app: { hooks: { hook: (name: string, hook: Hook) => void } }) => void }
  let found: Hook | undefined
  plugin({ hooks: { hook: (name, hook) => {
    if (name === 'render:html') found = hook
  } } })
  return found!
}

describe('the module\'s preview policy plugin (decision 0017)', () => {
  afterEach(() => {
    setResponseHeader.mockClear()
    vi.unstubAllEnvs()
  })

  it('gives the preview page under the app\'s base path its policy and headers, and leaves every other page alone', async () => {
    vi.stubEnv('SHADE_API_URL', 'https://admin.example')
    const hook = await renderHook()
    const html = { head: ['<style>a{}</style>'], body: [], bodyAppend: [] }
    hook(html, { event: { path: '/docs/about' } })
    expect(setResponseHeader).not.toHaveBeenCalled()
    for (const path of ['/docs/preview?token=t', '/docs/preview/?token=t', '/preview?token=t']) {
      hook(html, { event: { path } })
      expect(setResponseHeader).toHaveBeenCalledWith({ path }, 'content-security-policy', expect.stringContaining('frame-ancestors \'self\' https://admin.example'))
      expect(setResponseHeader).toHaveBeenCalledWith({ path }, 'cache-control', 'no-store')
    }
  })

  it('refuses a streamed preview, whose last scripts come after its headers went out', async () => {
    const hook = await renderHook()
    expect(() => hook({ head: [], body: [], bodyAppend: [] }, { event: { path: '/docs/preview' }, streaming: true })).toThrow(/stream/)
  })
})
