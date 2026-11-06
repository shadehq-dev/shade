import { describe, expect, it } from 'vitest'
import { ShadeApiError, type ShadeClient } from '@shadestack/core/sdk'
import { findPage, hasMainHeading, shadeFromEnv, slugOfSegments } from '../src/pages'

describe('findPage', () => {
  const asked: string[] = []
  const client = {
    page: async (slug: string) => {
      asked.push(slug)
      if (slug === 'missing') throw new ShadeApiError(404, 'Not found', 'NOT_FOUND')
      return { slug } as never
    }
  } as unknown as ShadeClient

  it('joins the segments into a slug, decoding them once whatever the framework did', async () => {
    expect(slugOfSegments([])).toBe('')
    expect(slugOfSegments(['news', 'spring-sale'])).toBe('news/spring-sale')
    expect(slugOfSegments(['caf%C3%A9'])).toBe('café')
    expect(await findPage(client, ['about'])).toEqual({ slug: 'about' })
    expect(await findPage(client, [])).toEqual({ slug: '' })
  })

  it('answers no page, not an error, for a missing page or a malformed segment', async () => {
    expect(await findPage(client, ['missing'])).toBeNull()
    asked.length = 0
    expect(slugOfSegments(['%'])).toBeNull()
    expect(await findPage(client, ['%E0%A4%A'])).toBeNull()
    expect(asked).toEqual([])
  })

  it('needs both environment variables', () => {
    expect(() => shadeFromEnv({ SHADE_API_URL: 'https://admin.example.com' })).toThrow(/SHADE_API_TOKEN/)
    expect(shadeFromEnv({ SHADE_API_URL: 'https://admin.example.com', SHADE_API_TOKEN: 'token' })).toBeDefined()
  })
})

describe('hasMainHeading', () => {
  const h1 = { id: 'h', type: 'element', tag: 'h1', children: [] }
  const tree = (...nodes: unknown[]) => ({ nodes })

  it('finds an h1 wherever the page can show one, not only among children', () => {
    expect(hasMainHeading(tree({ id: 'e', type: 'element', tag: 'main', children: [h1] }))).toBe(true)
    expect(hasMainHeading(tree({ id: 'i', type: 'if', condition: true, then: [], else: [h1] }))).toBe(true)
    expect(hasMainHeading(tree({ id: 'l', type: 'each', children: [], empty: [h1] }))).toBe(true)
    expect(hasMainHeading(tree({ id: 's', type: 'slot', name: 'default', fallback: [h1] }))).toBe(true)
    expect(hasMainHeading(tree({ id: 'c', type: 'component', component: 'hero', slots: { title: [h1] } }))).toBe(true)
  })

  it('answers no for a page without one, or without a tree', () => {
    expect(hasMainHeading(tree({ id: 'e', type: 'element', tag: 'h2', children: [] }))).toBe(false)
    expect(hasMainHeading(null)).toBe(false)
  })
})
