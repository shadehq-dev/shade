import { isShadeError } from '@shadestack/core/services'
import { Hono, type Handler } from 'hono'
import * as z from 'zod'
import { describe, expect, it } from 'vitest'
import { body, FileBody, jsonOf, jsonOrNothing, param, query, queryValues, rawBody, sendsJson } from '../../src/http/input.ts'
import { onError } from '../../src/http/errors.ts'
import type { AppEnv } from '../../src/http/env.ts'

/** Runs `handler` as the only route of an app and answers its JSON. */
function ask(handler: Handler<AppEnv>, init: RequestInit = {}, path = '/x/7') {
  const app = new Hono<AppEnv>().onError(onError).post('/x/:id', handler)
  return app.request(path, { method: 'POST', ...init })
}

describe('http input helpers', () => {
  describe('jsonOf', () => {
    it('parses JSON text', () => {
      expect(jsonOf('{"a":[1,2]}')).toEqual({ a: [1, 2] })
    })

    it('refuses malformed JSON as VALIDATION with the translation key', () => {
      try {
        jsonOf('{"a":')
        expect.unreachable()
      } catch (error) {
        expect(isShadeError(error) && error.code).toBe('VALIDATION')
        expect(isShadeError(error) && error.key).toBe('api.errors.bodyNotJson')
      }
    })
  })

  describe('jsonOrNothing', () => {
    it('gives the parsed value for JSON and undefined for anything else', () => {
      expect(jsonOrNothing('[1]')).toEqual([1])
      expect(jsonOrNothing('not json')).toBeUndefined()
    })
  })

  describe('sendsJson', () => {
    const says = async (contentType?: string) => {
      const response = await ask(c => c.json({ json: sendsJson(c) }), contentType ? { headers: { 'content-type': contentType }, body: '{}' } : {})
      return ((await response.json()) as { json: boolean }).json
    }

    it('accepts application/json and application/...+json, with parameters and any case', async () => {
      expect(await says('application/json')).toBe(true)
      expect(await says('application/json; charset=utf-8')).toBe(true)
      expect(await says('Application/JSON')).toBe(true)
      expect(await says('application/vnd.api+json')).toBe(true)
    })

    it('refuses other types and a missing header', async () => {
      expect(await says('text/plain')).toBe(false)
      expect(await says('application/jsonp')).toBe(false)
      expect(await says('text/json')).toBe(false)
      expect(await says()).toBe(false)
    })
  })

  describe('param', () => {
    it('gives a route parameter', async () => {
      const response = await ask(c => c.json({ id: param(c, 'id') }))
      expect(await response.json()).toEqual({ id: '7' })
    })

    it('refuses a missing route parameter as VALIDATION', async () => {
      const response = await ask(c => c.json({ id: param(c, 'nope') }))
      expect(response.status).toBe(422)
      expect(await response.json()).toMatchObject({ error: { code: 'VALIDATION', message: 'Missing route parameter "nope"' } })
    })
  })

  describe('rawBody', () => {
    const raw = async (init: RequestInit) => {
      const response = await ask(async c => c.json({ value: await rawBody(c) }), init)
      return { status: response.status, json: (await response.json()) as { value?: unknown, error?: { code: string, key?: string } } }
    }

    it('gives the JSON as sent, without defaults', async () => {
      expect((await raw({ body: '{"a":1}' })).json).toEqual({ value: { a: 1 } })
    })

    it('counts a missing, empty or blank body as {}', async () => {
      expect((await raw({})).json).toEqual({ value: {} })
      expect((await raw({ body: '' })).json).toEqual({ value: {} })
      expect((await raw({ body: '  \n ' })).json).toEqual({ value: {} })
    })

    it('refuses malformed JSON as VALIDATION, not a 500', async () => {
      const { status, json } = await raw({ body: '{"a":' })
      expect(status).toBe(422)
      expect(json.error).toMatchObject({ code: 'VALIDATION', key: 'api.errors.bodyNotJson' })
    })
  })

  describe('body', () => {
    const schema = z.object({ name: z.string(), count: z.number().default(3) })
    const parse = async (init: RequestInit) => {
      const response = await ask(async c => c.json(await body(c, schema)), init)
      return { status: response.status, json: (await response.json()) as Record<string, unknown> }
    }

    it('parses the body with the schema, filling its defaults', async () => {
      expect(await parse({ body: '{"name":"a"}' })).toEqual({ status: 200, json: { name: 'a', count: 3 } })
    })

    it('refuses malformed JSON as VALIDATION', async () => {
      const { status, json } = await parse({ body: 'nope' })
      expect(status).toBe(422)
      expect(json).toMatchObject({ error: { code: 'VALIDATION', key: 'api.errors.bodyNotJson' } })
    })

    it('treats a missing body as {} and so refuses it with the schema\'s issues', async () => {
      const { status, json } = await parse({})
      expect(status).toBe(422)
      expect(json).toMatchObject({ error: { code: 'VALIDATION', issues: [{ path: 'name' }] } })
    })

    it('refuses a body that does not fit the schema', async () => {
      expect((await parse({ body: '{"name":1}' })).status).toBe(422)
    })
  })

  describe('FileBody', () => {
    it('wraps an uploaded file and leaves its checking to the service', () => {
      expect(FileBody.parse({ file: { any: 'thing' } })).toEqual({ file: { any: 'thing' } })
    })
  })

  describe('query', () => {
    const schema = z.object({ q: z.string().optional(), tag: z.union([z.string(), z.array(z.string())]).optional() })
    const read = async (search: string) => {
      const response = await ask(c => c.json(query(c, schema)), {}, `/x/7${search}`)
      return { status: response.status, json: (await response.json()) as Record<string, unknown> }
    }

    it('gives a single key as a value', async () => {
      expect(await read('?q=a')).toEqual({ status: 200, json: { q: 'a' } })
    })

    it('gives a repeated key as an array, in order', async () => {
      expect(await read('?tag=a&tag=b&tag=c')).toEqual({ status: 200, json: { tag: ['a', 'b', 'c'] } })
    })

    it('gives a key sent once as a plain value even when the schema also allows an array', async () => {
      expect((await read('?tag=a')).json).toEqual({ tag: 'a' })
    })

    it('refuses a repeated key where the schema wants one value', async () => {
      const response = await ask(c => c.json(query(c, z.object({ q: z.string() }))), {}, '/x/7?q=a&q=b')
      expect(response.status).toBe(422)
    })

    it('parses an empty query string with the schema', async () => {
      expect(await read('')).toEqual({ status: 200, json: {} })
    })
  })

  describe('queryValues', () => {
    const read = async (search: string) => {
      const response = await ask(c => c.json(queryValues(c)), {}, `/x/7${search}`)
      return (await response.json()) as Record<string, unknown>
    }

    it('gives a single key as a value and a repeated key as a list, in order', async () => {
      expect(await read('?q=a&tag=a&tag=b')).toEqual({ q: 'a', tag: ['a', 'b'] })
    })

    it('gives a key sent without a value as an empty string', async () => {
      expect(await read('?q')).toEqual({ q: '' })
    })

    it('gives an empty query string as an empty record', async () => {
      expect(await read('')).toEqual({})
    })
  })
})
