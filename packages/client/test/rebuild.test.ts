import { describe, expect, it } from 'vitest'
import { readRebuildRequest, rebuildTokenMatches } from '../src/rebuild.ts'

const TOKEN = 'rebuild-token-of-the-site'
const post = (url: string, headers: Record<string, string> = {}) => new Request(url, { method: 'POST', headers })

describe('a frontend\'s rebuild route (SHADE\'s build hook)', () => {
  it('takes the token in the address, as a build hook carries it, or as a bearer token', async () => {
    expect(await readRebuildRequest(post(`https://site.example/shade-rebuild?token=${TOKEN}`), TOKEN)).toBeNull()
    expect(await readRebuildRequest(post('https://site.example/shade-rebuild', { authorization: `Bearer ${TOKEN}` }), TOKEN)).toBeNull()
  })

  it('refuses a wrong, missing or longer token with 401, and saying nothing about it', async () => {
    for (const request of [post('https://site.example/shade-rebuild?token=nope'), post('https://site.example/shade-rebuild'), post(`https://site.example/shade-rebuild?token=${TOKEN}x`)]) {
      const answer = await readRebuildRequest(request, TOKEN)
      expect(answer?.status).toBe(401)
      expect(await answer?.text()).toBe('')
      expect(answer?.headers.get('cache-control')).toBe('no-store')
    }
  })

  it('refuses everything while the site has no rebuild token', async () => {
    expect((await readRebuildRequest(post('https://site.example/shade-rebuild?token='), undefined))?.status).toBe(401)
    expect((await readRebuildRequest(post('https://site.example/shade-rebuild?token='), ''))?.status).toBe(401)
  })

  it('takes POST only', async () => {
    const answer = await readRebuildRequest(new Request(`https://site.example/shade-rebuild?token=${TOKEN}`), TOKEN)
    expect(answer?.status).toBe(405)
    expect(answer?.headers.get('allow')).toBe('POST')
  })

  it('compares tokens of any length without telling their length', async () => {
    expect(await rebuildTokenMatches(TOKEN, TOKEN)).toBe(true)
    expect(await rebuildTokenMatches('short', TOKEN)).toBe(false)
    expect(await rebuildTokenMatches(null, TOKEN)).toBe(false)
    expect(await rebuildTokenMatches('', '')).toBe(false)
  })
})
