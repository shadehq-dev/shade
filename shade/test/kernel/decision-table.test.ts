import { afterAll, describe, expect, it, vi } from 'vitest'
import { moduleActor, moduleReader, programActor, systemActor, type Actor, type ApiTokenKind } from '../../kernel/actor.ts'
import { classesOf, decide, listActions, listSteps, registerActions, resetPermissions, setModuleGrants, type DecideTarget, type Decision } from '../../kernel/permissions.ts'
import { registerCollectionActions } from '../../modules/content/entries/shared/permissions.ts'
import { defineEntity, entityActionsOf } from '../../kernel/entities/index.ts'
import { setCustomRoles } from '../../modules/team/team/shared/roles.ts'
import { setInstalledModuleSwitch } from '../../kernel/modules/switch.ts'

/*
 * The decision table (decision 0010 point 7): `decide`'s answer and reason for every registered action, core's, a
 * fixture collection's and a fixture module's, and every step, against every kind of principal, with the module's
 * switch unset, on and off; and `classesOf` for each. The snapshot beside this file is committed: a change that moves
 * it changes who may do what, and says so in its pull request. Below it, the rows of a switched module's action.
 */

const ID = '00000000-0000-4000-8000-000000000001'
const OTHER = '00000000-0000-4000-8000-000000000002'

const member = (role: Actor['role'], extra: Partial<Actor> = {}): Actor => ({ id: ID, role, name: role, ...extra })
const token = (kind: ApiTokenKind, actions: string[] = []) => ({ token: { kind, actions } })

const PRINCIPALS: Readonly<Record<string, Actor>> = {
  'admin': member('admin'),
  'editor': member('editor'),
  'editor with a custom role': member('editor', { customRole: 'writer' }),
  'editor with an unknown custom role': member('editor', { customRole: 'gone' }),
  'plugin role holder': member('editor', { customRole: 'probe.manager' }),
  'ai': member('ai'),
  'read token (admin)': member('admin', token('read')),
  'read token (editor)': member('editor', token('read')),
  'build token (admin)': member('admin', token('build')),
  'build token (editor)': member('editor', token('build')),
  'data token (editor)': member('editor', token('data', ['collections.notes.read', 'collections.notes.update', 'collections.faq.delete', 'probe.items.read'])),
  'automation token (admin)': member('admin', token('automation', ['settings.read', 'settings.update', 'media.upload', 'team.read', 'audit.export', 'collections.notes.publish', 'probe.items.manage'])),
  'automation token (custom role)': member('editor', { customRole: 'writer', ...token('automation', ['collections.notes.update', 'collections.notes.publish', 'media.read']) }),
  'mcp token (ai)': member('ai', token('mcp')),
  'mcp token (admin)': member('admin', token('mcp')),
  'program token kind (editor)': member('editor', token('program', ['content.read'])),
  'plugin with uses': moduleActor('probe'),
  'plugin without uses': moduleActor('quiet'),
  'plugin reader': moduleReader('probe'),
  'program': programActor('crm', ['content.read', 'collections.notes.read', 'collections.notes.create', 'media.upload', 'team.read']),
  'system': systemActor('decision-table')
}

/** The module's switch: unset (nothing is off, as in tests and scripts), the module on, the module off. */
const SWITCHES: Readonly<Record<string, () => void>> = {
  unset: () => setInstalledModuleSwitch([], []),
  on: () => setInstalledModuleSwitch(['probe', 'quiet'], ['probe', 'quiet']),
  off: () => setInstalledModuleSwitch(['probe', 'quiet'], ['quiet'])
}

function register(): void {
  registerCollectionActions([
    { slug: 'notes', fields: [{ name: 'title', kind: 'text' }, { name: 'body', kind: 'text' }] },
    { slug: 'faq', aiDeletes: true, access: { editor: ['read', 'create', 'update', 'publish', 'delete'], ai: ['read', 'update', 'delete'] } },
    { slug: 'landing', linkable: true, classes: ['never-package'], access: { editor: ['read', 'update'] } },
    { slug: 'probe-things', plugin: 'probe', access: { editor: ['read', 'create'], ai: ['read'] } }
  ])
  registerActions('probe', {
    'probe.items.read': [],
    'probe.items.manage': ['never-ai'],
    'probe.settings.manage': ['admin'],
    'probe.secret.read': ['never-package', 'in-person'],
    // A record entity's generated names (RS5b): `probe.records.*` from the declaration, gathered as the module's own.
    ...entityActionsOf([defineEntity({
      name: 'records',
      module: 'probe',
      label: { singular: 'Record', plural: 'Records' },
      behaviour: 'record',
      fields: [{ kind: 'text', name: 'title', label: 'Title', required: true }]
    })])
  } as never, { editor: ['probe.items.read', 'probe.items.manage', 'probe.records.read'], ai: ['probe.items.read'] } as never)
  setModuleGrants('probe', ['probe.items.read', 'probe.items.manage', 'content.read', 'media.upload', 'collections.notes.read', 'collections.probe-things.create'])
  setCustomRoles([
    { key: 'writer', actions: ['content.read', 'media.read', 'media.update', 'collections.notes.read', 'collections.notes.update', 'collections.notes.publish', 'collections.faq.delete', 'settings.read', 'team.read', 'rebuild.trigger', 'build.report', 'probe.items.read'], entryLimits: { notes: 'own' } },
    { key: 'probe.manager', plugin: 'probe', grants: [{ action: 'probe.items.read' }, { action: 'probe.items.manage', entries: 'group' }, { action: 'team.roles.give', roles: ['probe.manager'] }] }
  ])
}

const answer = (decision: Decision): string => (decision.allowed ? 'allowed' : decision.class ? `${decision.reason}:${decision.class}` : decision.reason)

/** Every action and step, A–Z, with an unknown one. */
function actions(): string[] {
  return [...new Set([...listActions(), ...listSteps(), 'unknown.thing'])].sort()
}

function table(target?: DecideTarget, only?: (action: string) => boolean): Record<string, Record<string, Record<string, string>>> {
  const result: Record<string, Record<string, Record<string, string>>> = {}
  for (const [state, set] of Object.entries(SWITCHES)) {
    set()
    result[state] = {}
    for (const action of actions().filter(only ?? (() => true))) {
      result[state][action] = Object.fromEntries(Object.entries(PRINCIPALS).map(([name, actor]) => [name, answer(decide(actor, action, target))]))
    }
  }
  return result
}

describe('the decision table', () => {
  afterAll(() => {
    setInstalledModuleSwitch([], [])
    resetPermissions()
  })

  it('answers every principal, action and switch state as the committed snapshot does', async () => {
    resetPermissions()
    register()
    const snapshot = {
      classes: Object.fromEntries(actions().map(action => [action, classesOf(action)])),
      decisions: table(),
      // An entry someone else created, in no group: what an entry limit (`own`, `group`) leaves out.
      othersEntry: table({ entry: { createdBy: OTHER, groups: [] }, groups: [] }, action => /^(collections|probe)\./.test(action)),
      // The actor's own entry.
      ownEntry: table({ entry: { createdBy: ID, groups: [] }, groups: [] }, action => /^(collections|probe)\./.test(action))
    }
    await expect(`${JSON.stringify(snapshot, null, 2)}\n`).toMatchFileSnapshot('./decision-table.snapshot.json')
  })

  it('refuses a switched module\'s action and step to every principal, admin included, while the module is off or paused', async () => {
    // A registry of its own, so the fixture module never reaches the snapshot (a reset keeps the modules' declarations).
    vi.resetModules()
    const permissions = await import('../../kernel/permissions.ts')
    const modules = await import('../../kernel/module-switch.ts')
    modules.registerModules([{ name: 'fixture', parts: ['fixture'], always: false, switch: true }])
    permissions.registerModulePermissions([{ module: 'fixture', namespaces: ['fixture'], actions: { 'fixture.run': [] }, steps: { 'fixture.confirm': [] } }])
    const rows = (state: 'on' | 'off' | 'paused') => {
      modules.setModuleSwitch(state === 'off' ? ['fixture'] : [], state === 'paused' ? ['fixture'] : [])
      return Object.fromEntries(['fixture.run', 'fixture.confirm'].map(action => [action, Object.fromEntries(Object.entries(PRINCIPALS).map(([name, actor]) => [name, answer(permissions.decide(actor, action))]))]))
    }
    const everyone = (reason: string) => Object.fromEntries(Object.keys(PRINCIPALS).map(name => [name, reason]))
    expect(rows('off')).toEqual({ 'fixture.run': everyone('switched-off'), 'fixture.confirm': everyone('switched-off') })
    expect(rows('paused')).toEqual({ 'fixture.run': everyone('switched-off'), 'fixture.confirm': everyone('switched-off') })
    const on = rows('on')
    expect(on['fixture.run']!.admin).toBe('allowed')
    expect(on['fixture.confirm']!.admin).toBe('allowed')
    expect(Object.values(on).flatMap(row => Object.values(row))).not.toContain('switched-off')
    vi.resetModules()
  })
})
