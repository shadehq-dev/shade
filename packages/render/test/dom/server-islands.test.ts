import { describe, expect, it, vi } from 'vitest'
import { loadServerIslands, serverIslandAddress, serverIslandOrigin } from '../../src/dom/server-islands.ts'

/** A placeholder as the loader sees it: its attribute, whether it is on the page, what it was filled with. */
function wrapper(token: string) {
  const attributes = new Map([['data-shade-defer', token]])
  const filled: string[] = []
  const element = {
    isConnected: true,
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
    ownerDocument: {
      createElement: () => {
        const template = { innerHTML: '', get content() {
          return template.innerHTML
        } }
        return template
      }
    },
    replaceChildren: (content: string) => void filled.push(content)
  }
  return { element, filled }
}

const root = (...elements: unknown[]) => ({ querySelectorAll: vi.fn(() => elements) }) as unknown as ParentNode
const answer = (html: string, status = 200, type = 'text/html; charset=utf-8') => vi.fn(async () => new Response(html, { status, headers: { 'content-type': type } }))

describe('loadServerIslands (decision 0017)', () => {
  it('asks the site\'s own island route for each placeholder, with the visitor\'s cookie, and puts the answer in it', async () => {
    const one = wrapper('tok-1')
    const two = wrapper('tok-2')
    const fetcher = answer('<p>Welcome back, Sam</p>')
    const page = root(one.element, two.element)
    await loadServerIslands({ root: page, fetcher: fetcher as unknown as typeof fetch })
    expect(page.querySelectorAll).toHaveBeenCalledWith('shade-island[data-shade-defer]')
    expect(fetcher).toHaveBeenCalledWith('/shade-island?island=tok-1', { credentials: 'same-origin', headers: { accept: 'text/html' } })
    expect(fetcher).toHaveBeenCalledWith('/shade-island?island=tok-2', expect.anything())
    expect(one.filled).toEqual(['<p>Welcome back, Sam</p>'])
    expect(two.filled).toEqual(['<p>Welcome back, Sam</p>'])
  })

  it('asks once per payload, again only for a new one', async () => {
    const one = wrapper('tok-1')
    const fetcher = answer('<p>Hi</p>')
    await loadServerIslands({ root: root(one.element), fetcher: fetcher as unknown as typeof fetch })
    await loadServerIslands({ root: root(one.element), fetcher: fetcher as unknown as typeof fetch })
    expect(fetcher).toHaveBeenCalledTimes(1)
    one.element.setAttribute('data-shade-defer', 'tok-new')
    await loadServerIslands({ root: root(one.element), fetcher: fetcher as unknown as typeof fetch })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('asks again on the next call after a request that failed or an answer it refused', async () => {
    for (const failing of [answer('', 500), answer('{"a":1}', 200, 'application/json'), vi.fn(async () => {
      throw new Error('offline')
    })]) {
      const one = wrapper('tok')
      await loadServerIslands({ root: root(one.element), fetcher: failing as unknown as typeof fetch })
      await loadServerIslands({ root: root(one.element), fetcher: answer('<p>Hi</p>') as unknown as typeof fetch })
      expect(one.filled).toEqual(['<p>Hi</p>'])
    }
  })

  it('leaves the placeholder empty for a refusal, an answer that is not HTML, a failed request, or a wrapper gone meanwhile', async () => {
    for (const fetcher of [answer('', 400), answer('{"a":1}', 200, 'application/json'), vi.fn(async () => {
      throw new Error('offline')
    })]) {
      const one = wrapper('tok')
      await loadServerIslands({ root: root(one.element), fetcher: fetcher as unknown as typeof fetch })
      expect(one.filled).toEqual([])
    }
    const gone = wrapper('tok')
    const late = vi.fn(async () => {
      gone.element.isConnected = false
      return new Response('<p>Hi</p>', { headers: { 'content-type': 'text/html' } })
    })
    await loadServerIslands({ root: root(gone.element), fetcher: late as unknown as typeof fetch })
    expect(gone.filled).toEqual([])
  })

  it('asks the island route under the site\'s base path, as each framework gives it', async () => {
    for (const [base, asked] of [['/docs', '/docs/shade-island'], ['/docs/', '/docs/shade-island'], ['/', '/shade-island'], ['', '/shade-island'], ['/a/b-c_d.e', '/a/b-c_d.e/shade-island']] as const) {
      const one = wrapper(`tok-${base}`)
      const fetcher = answer('<p>Hi</p>')
      await loadServerIslands({ base, root: root(one.element), fetcher: fetcher as unknown as typeof fetch })
      expect(fetcher).toHaveBeenCalledWith(`${asked}?island=${encodeURIComponent(`tok-${base}`)}`, expect.anything())
    }
  })

  it('asks a route at another address of the site with the visitor\'s cookies for it, and refuses anything but an http(s) origin (plan FK1)', async () => {
    const one = wrapper('tok-o')
    const fetcher = answer('<p>Hi</p>')
    await loadServerIslands({ origin: 'https://islands.api.example.com', base: '/ignored', root: root(one.element), fetcher: fetcher as unknown as typeof fetch })
    expect(fetcher).toHaveBeenCalledWith('https://islands.api.example.com/shade-island?island=tok-o', { credentials: 'include', headers: { accept: 'text/html' } })
    expect(serverIslandOrigin('http://localhost:4323/')).toBe('http://localhost:4323/shade-island')
    for (const origin of ['https://islands.example.com/x', 'javascript:alert(1)', '//islands.example.com', 'islands.example.com', 'https://islands.example.com?x', 'ftp://islands.example.com', '']) {
      expect(() => serverIslandOrigin(origin), origin).toThrow(/origin must be an http\(s\) address/)
      const refused = answer('<p>Hi</p>')
      await expect(loadServerIslands({ origin, root: root(wrapper('tok').element), fetcher: refused as unknown as typeof fetch })).rejects.toThrow(/origin/)
      expect(refused).not.toHaveBeenCalled()
    }
  })

  it('refuses a base that could leave the page\'s origin or isn\'t a path, before asking anything', async () => {
    for (const base of ['//evil.example', '/docs//x', 'https://evil.example', 'docs', 'javascript:alert(1)', '/\\evil.example', '/docs?x=1', '/docs#x', ' /docs', '/döcs']) {
      expect(() => serverIslandAddress(base), base).toThrow(/base path/)
      const fetcher = answer('<p>Hi</p>')
      await expect(loadServerIslands({ base, root: root(wrapper('tok').element), fetcher: fetcher as unknown as typeof fetch })).rejects.toThrow(/base path/)
      expect(fetcher).not.toHaveBeenCalled()
    }
  })
})
