import { afterEach, describe, expect, it } from 'vitest'
import { forPlugin, type ServiceContext } from '../../../../kernel/context.ts'
import { pluginActor, programActor } from '../../../../kernel/actor.ts'
import { resetPermissions, setPluginGrants } from '../../../../kernel/permissions.ts'
import { requestRebuild } from '../../../../features/content-delivery/server/rebuild.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/*
 * A plugin asks for a rebuild after a change of its own (decision 0013): gathered with every other request by the
 * rebuild trigger, named after the plugin in the reasons it keeps, and never from a request that changes nothing.
 */
describe('requestRebuild', () => {
  afterEach(() => resetPermissions())

  const requests: [string, string | null | undefined][] = []
  const context = (actor: ServiceContext['actor'], plugin?: string): ServiceContext => {
    const ctx = {
      db: undefined as never,
      log,
      trace,
      actor,
      via: 'admin',
      get files(): never {
        throw new Error('unused')
      },
      rebuild: { request: (reason: string, by?: string | null) => void requests.push([reason, by]), flush: async () => {} }
    } as ServiceContext
    return plugin ? forPlugin(ctx, plugin) : ctx
  }
  const editor = { id: '11111111-1111-4111-8111-111111111111', role: 'editor' as const, name: 'Ed' }

  it('asks for an editor’s change, with the plugin’s name and one line of reason', () => {
    requests.length = 0
    requestRebuild(context(editor, 'site-builder'), 'update\n  theme')
    requestRebuild(context(editor, 'site-builder'), `${'x'.repeat(300)}`)
    expect(requests).toEqual([['site-builder: update theme', editor.id], [`site-builder: ${'x'.repeat(200)}`, editor.id]])
  })

  it('needs rebuild.request in the uses of the plugin’s own actor, and refuses a read token and no actor', () => {
    requests.length = 0
    expect(() => requestRebuild(context(pluginActor('site-builder'), 'site-builder'), 'nightly')).toThrow(/rebuild\.request is not in the manifest's uses/)
    setPluginGrants('site-builder', ['rebuild.request'])
    requestRebuild(context(pluginActor('site-builder'), 'site-builder'), 'nightly')
    expect(requests).toEqual([['site-builder: nightly', pluginActor('site-builder').id]])
    expect(() => requestRebuild(context({ ...editor, token: { kind: 'read', actions: [] } }, 'site-builder'), 'x')).toThrow(/A read token changes nothing/)
    expect(() => requestRebuild(context(null, 'site-builder'), 'x')).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
    // Only from a plugin's code, with the context SHADE gave it.
    expect(() => requestRebuild(context(editor), 'x')).toThrow('requestRebuild needs the context SHADE gave the plugin’s code: not one made up')
  })

  it('needs rebuild.request in the uses of a program calling a plugin’s route with its token (decision 0002 point 14)', () => {
    requests.length = 0
    expect(() => requestRebuild(context(programActor('price-model', ['content.read']), 'site-builder'), 'x')).toThrow(/Program "price-model" may not ask for a rebuild/)
    requestRebuild(context(programActor('price-model', ['rebuild.request']), 'site-builder'), 'prices')
    expect(requests).toEqual([['site-builder: prices', programActor('price-model', []).id]])
  })
})
