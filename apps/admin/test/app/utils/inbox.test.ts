import { describe, expect, it } from 'vitest'
import type { ModuleInboxItem } from '@shadestack/core/schema'
import { inboxReader, inboxSourcesOf, inboxView, type ModuleInboxSourceItem } from '../../../app/utils/inbox.ts'
import type { InboxSource, InboxSourceView } from '../../../app/utils/build-admin-nav.ts'

const view = (source: InboxSource): InboxSourceView => ({ ...source, name: source.label, waiting: 1 })
const ai: InboxSource = { key: 'core:ai-changes', plugin: null, label: 'AI changes', icon: 'i-lucide-sparkles', count: '/api/ai-changes/count', items: '/api/ai-changes/inbox', to: '/ai-changes' }
const greeter: InboxSource = { key: 'greeter:submissions', plugin: 'greeter', label: 'Form submissions', icon: 'i-lucide-inbox', count: '/api/packages/greeter/unread-count', items: '/api/packages/greeter/inbox', to: '/modules/greeter/submissions' }
const item = (id: string, at: string): ModuleInboxItem => ({ id, title: id, at, to: '/x' })

describe('the Inbox’s sources', () => {
  const plugins: ModuleInboxSourceItem[] = [
    { plugin: 'greeter', id: 'submissions', label: 'greeter.sidebar', icon: 'i-lucide-inbox', requires: 'greeter.submissions.read', count: '/unread-count', items: '/inbox', to: '/modules/greeter/submissions' },
    { plugin: 'ledger', id: 'orders-to-ship', label: 'ledger.widgets.toShip', icon: 'i-lucide-package', requires: 'ledger.orders.read', count: '/orders/to-ship-count', items: '/orders/to-ship/inbox', to: '/modules/ledger/orders' }
  ]
  const core = [{ id: 'ai-changes', label: 'app.nav.aiChanges', icon: 'i-lucide-sparkles', requires: 'content.read', count: '/api/ai-changes/count', items: '/api/ai-changes/inbox', to: '/ai-changes', feature: 'ai' }]

  it('are core’s and the plugins’ that are on, with each plugin’s routes under its prefix', () => {
    const sources = inboxSourcesOf(core, plugins, ['greeter'])
    expect(sources.map(source => source.key)).toEqual(['core:ai-changes', 'greeter:submissions'])
    expect(sources[0]).toMatchObject({ plugin: null, count: '/api/ai-changes/count', feature: 'ai' })
    expect(sources[1]).toMatchObject({ plugin: 'greeter', count: '/api/packages/greeter/unread-count', items: '/api/packages/greeter/inbox', to: '/modules/greeter/submissions' })
  })

  it('drop a plugin’s source once it is switched off, and every plugin’s until the switch is read', () => {
    expect(inboxSourcesOf(core, plugins, ['greeter', 'ledger']).map(source => source.key)).toContain('ledger:orders-to-ship')
    expect(inboxSourcesOf(core, plugins, []).map(source => source.key)).toEqual(['core:ai-changes'])
    expect(inboxSourcesOf(core, plugins, null).map(source => source.key)).toEqual(['core:ai-changes'])
  })
})

describe('the Inbox screen', () => {
  const sources = [view(ai), view(greeter)]

  it('is loading until every source is read', () => {
    expect(inboxView(sources, null, null)).toEqual({ state: 'loading', rows: [], failed: [] })
  })

  it('lists the newest first by the moment each item names, whatever its offset', () => {
    // 10:30+02:00 is 08:30Z, so before 09:00Z, though it sorts after it as text.
    const read = { 'core:ai-changes': [item('summer', '2026-11-27T10:30:00+02:00')], 'greeter:submissions': [item('utc', '2026-11-27T09:00:00Z'), item('west', '2026-11-27T05:00:00-05:00')] }
    expect(inboxView(sources, read, null).rows.map(row => row.id)).toEqual(['west', 'utc', 'summer'])
  })

  it('shows only the chosen source, and says nothing waits when it has nothing', () => {
    const read = { 'core:ai-changes': [], 'greeter:submissions': [item('ann', '2026-11-27T09:00:00Z')] }
    expect(inboxView(sources, read, 'greeter:submissions')).toMatchObject({ state: 'list', rows: [{ key: 'greeter:submissions:ann' }] })
    expect(inboxView(sources, read, 'core:ai-changes')).toEqual({ state: 'empty', rows: [], failed: [] })
  })

  it('names a source that could not be read, beside the others’ items or alone', () => {
    const read = { 'core:ai-changes': 'failed' as const, 'greeter:submissions': [item('ann', '2026-11-27T09:00:00Z')] }
    expect(inboxView(sources, read, null)).toMatchObject({ state: 'list', failed: [{ key: 'core:ai-changes' }] })
    expect(inboxView(sources, read, 'core:ai-changes')).toMatchObject({ state: 'failed', rows: [], failed: [{ key: 'core:ai-changes' }] })
  })
})

describe('reading the Inbox', () => {
  it('marks a source that fails, and on a retry is loading again until it is read', async () => {
    let fails = true
    const { items, load } = inboxReader(source => source.plugin && fails ? Promise.reject(new Error('down')) : Promise.resolve([item(source.key, '2026-11-27T09:00:00Z')]))
    await load([ai, greeter])
    expect(items.value).toEqual({ 'core:ai-changes': [item('core:ai-changes', '2026-11-27T09:00:00Z')], 'greeter:submissions': 'failed' })

    fails = false
    const retry = load([ai, greeter])
    expect(items.value).toBeNull()
    await retry
    expect(items.value?.['greeter:submissions']).toEqual([item('greeter:submissions', '2026-11-27T09:00:00Z')])
  })

  it('keeps the newest read when an older one ends after it', async () => {
    const pending: Array<() => void> = []
    const { items, load } = inboxReader(source => new Promise((resolve) => {
      pending.push(() => resolve([item(source.key, '2026-11-27T09:00:00Z')]))
    }))
    const older = load([ai, greeter])
    const newer = load([ai])
    pending[2]!()
    await newer
    pending[0]!()
    pending[1]!()
    await older
    expect(Object.keys(items.value ?? {})).toEqual(['core:ai-changes'])
  })
})
