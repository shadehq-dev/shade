import type { ServiceContext } from '@shadestack/core/services'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { stepCache } from '../../../../shade/kernel/context.ts'
import type { Runtime } from '../../src/bootstrap/runtime.ts'
import { closeRequestSteps, requestContext } from '../../src/http/context.ts'
import type { AppEnv } from '../../src/http/env.ts'

/*
 * What a request keeps ends with it (decision 0019 point 8.3): the step `requestContext` opens is closed once the request
 * is answered, so a context kept past it (a timer, a body still streaming, work left running) reads every time.
 */
describe('the step of a request', () => {
  const runtime = { db: {}, config: {} } as unknown as Runtime
  const cache = stepCache<number>()

  function app(kept: ServiceContext[]) {
    let reads = 0
    const load = async () => ++reads
    const server = new Hono<AppEnv>()
      .use(async (c, next) => {
        c.set('runtime', runtime)
        await next()
      })
      .use(closeRequestSteps)
      .get('/', async (c) => {
        const ctx = requestContext(c, 'admin')
        kept.push(ctx)
        return c.json({ first: await cache.read(ctx, 'shop', load), again: await cache.read(ctx, 'shop', load) })
      })
    return { server, load }
  }

  it('keeps a read for the request, and reads every time once it is answered', async () => {
    const kept: ServiceContext[] = []
    const { server, load } = app(kept)
    expect(await (await server.request('/')).json()).toEqual({ first: 1, again: 1 })
    // The context outlived its request: what it kept is gone, and nothing is kept any more.
    expect(await cache.read(kept[0]!, 'shop', load)).toBe(2)
    expect(await cache.read(kept[0]!, 'shop', load)).toBe(3)
    // The next request has a step of its own.
    expect(await (await server.request('/')).json()).toEqual({ first: 4, again: 4 })
  })

  it('opens no step outside the app, or once the request is answered', async () => {
    const c = { var: { runtime } } as unknown as Parameters<typeof requestContext>[0]
    let reads = 0
    const ctx = requestContext(c, 'api')
    await cache.read(ctx, 'shop', async () => ++reads)
    await cache.read(ctx, 'shop', async () => ++reads)
    expect(reads).toBe(2)
  })

  it('closes the step when the handler throws', async () => {
    const kept: ServiceContext[] = []
    let reads = 0
    const load = async () => ++reads
    const server = new Hono<AppEnv>()
      .use(async (c, next) => {
        c.set('runtime', runtime)
        await next()
      })
      .use(closeRequestSteps)
      .get('/', async (c) => {
        const ctx = requestContext(c, 'admin')
        kept.push(ctx)
        await cache.read(ctx, 'shop', load)
        throw new Error('the handler failed')
      })
      .onError((_error, c) => c.text('failed', 500))
    expect((await server.request('/')).status).toBe(500)
    // The step was closed although the handler threw: the kept context reads every time.
    expect(await cache.read(kept[0]!, 'shop', load)).toBe(2)
    expect(await cache.read(kept[0]!, 'shop', load)).toBe(3)
  })
})
