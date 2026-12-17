import { afterEach, describe, expect, it } from 'vitest'
import { forModule, type ServiceContext } from '../../../../../kernel/context.ts'
import { moduleActor, programActor } from '../../../../../kernel/actor.ts'
import { resetPermissions, setModuleGrants } from '../../../../../kernel/permissions.ts'
import { requestRebuild } from '../../../../../modules/delivery/content-delivery/server/rebuild.ts'
import { testContext } from '../../../../testing/context.ts'

/*
 * A module asks for a rebuild after a change of its own (decision 0012): gathered with every other request by the
 * rebuild trigger, named after the module in the reasons it keeps, and never from a request that changes nothing.
 */
describe('requestRebuild', () => {
  afterEach(() => resetPermissions())

  const requests: [string, string | null | undefined][] = []
  const context = (actor: ServiceContext['actor'], plugin?: string): ServiceContext => {
    const ctx = testContext(undefined as never, {
      actor,
      rebuild: { request: (reason: string, by?: string | null) => void requests.push([reason, by]), flush: async () => {} }
    })
    return plugin ? forModule(ctx, plugin) : ctx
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
    expect(() => requestRebuild(context(moduleActor('site-builder'), 'site-builder'), 'nightly')).toThrow(/rebuild\.request is not in the manifest's uses/)
    setModuleGrants('site-builder', ['rebuild.request'])
    requestRebuild(context(moduleActor('site-builder'), 'site-builder'), 'nightly')
    expect(requests).toEqual([['site-builder: nightly', moduleActor('site-builder').id]])
    expect(() => requestRebuild(context({ ...editor, token: { kind: 'read', actions: [] } }, 'site-builder'), 'x')).toThrow(/A read token changes nothing/)
    expect(() => requestRebuild(context(null, 'site-builder'), 'x')).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
    // Only from a module's code, with the context SHADE gave it.
    expect(() => requestRebuild(context(editor), 'x')).toThrow('requestRebuild needs the context SHADE gave the plugin’s code: not one made up')
  })

  it('needs rebuild.request in the uses of a program calling a plugin’s route with its token (decision 0006 point 2)', () => {
    requests.length = 0
    expect(() => requestRebuild(context(programActor('price-model', ['content.read']), 'site-builder'), 'x')).toThrow(/Program "price-model" may not ask for a rebuild/)
    requestRebuild(context(programActor('price-model', ['rebuild.request']), 'site-builder'), 'prices')
    expect(requests).toEqual([['site-builder: prices', programActor('price-model', []).id]])
  })
})
