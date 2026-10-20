import { afterEach, describe, expect, it } from 'vitest'
import { asPlugin, type ServiceContext } from '../../../platform/context'
import { pluginActor } from '../../../platform/actor'
import { resetPermissions, setPluginGrants } from '../../../platform/permissions'
import { requestRebuild } from './rebuild'

/*
 * A plugin asks for a rebuild after a change of its own (decision 0059): gathered with every other request by the
 * deploy trigger, named after the plugin in the deploy log, and never from a request that changes nothing.
 */
describe('requestRebuild', () => {
  afterEach(() => resetPermissions())

  const requests: [string, string | null | undefined][] = []
  const context = (actor: ServiceContext['actor'], plugin?: string): ServiceContext => {
    const ctx = {
      db: undefined as never,
      actor,
      via: 'admin',
      get storage(): never {
        throw new Error('unused')
      },
      deploy: { request: (reason: string, by?: string | null) => void requests.push([reason, by]), flush: async () => {} },
      hooks: { run: async () => {} }
    } as ServiceContext
    return plugin ? asPlugin(ctx, plugin) : ctx
  }
  const editor = { id: '11111111-1111-4111-8111-111111111111', role: 'editor' as const, name: 'Ed' }

  it('asks for an editor’s change, with the plugin’s name and one line of reason', () => {
    requests.length = 0
    requestRebuild(context(editor, 'site-builder'), 'update\n  theme')
    requestRebuild(context(editor, 'site-builder'), `${'x'.repeat(300)}`)
    expect(requests).toEqual([['site-builder: update theme', editor.id], [`site-builder: ${'x'.repeat(200)}`, editor.id]])
  })

  it('needs deploy.request in the uses of the plugin’s own actor, and refuses a read token and no actor', () => {
    requests.length = 0
    expect(() => requestRebuild(context(pluginActor('site-builder'), 'site-builder'), 'nightly')).toThrow(/deploy\.request is not in the manifest's uses/)
    setPluginGrants('site-builder', ['deploy.request'])
    requestRebuild(context(pluginActor('site-builder'), 'site-builder'), 'nightly')
    expect(requests).toEqual([['site-builder: nightly', pluginActor('site-builder').id]])
    expect(() => requestRebuild(context({ ...editor, readOnly: true }, 'site-builder'), 'x')).toThrow(/A read token changes nothing/)
    expect(() => requestRebuild(context(null, 'site-builder'), 'x')).toThrow(expect.objectContaining({ code: 'UNAUTHORIZED' }))
    // Only from a plugin's code, with the context SHADE gave it.
    expect(() => requestRebuild(context(editor), 'x')).toThrow(/called by a plugin's code/)
  })
})
