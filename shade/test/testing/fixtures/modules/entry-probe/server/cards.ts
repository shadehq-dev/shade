import type { FieldCheck, FieldCheckResult, ValueChanges } from '@shadestack/module-sdk/server'
import type { ProbeCard } from '../shared/cards.ts'

const asCard = (value: unknown): Partial<ProbeCard> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Partial<ProbeCard> : {})

/**
 * The fixture's field check (decision 0008), `entry-probe:card`: a card is `{ label, size }`; the label is trimmed and
 * the size is 1 unless given (1 to 3); a picture (`{ mediaId }`) is kept, anything else left out. A label is needed to
 * publish, not for a draft. Its changes are the card's, changed in the keys that differ, with its new label as its
 * words (and the language asked for, for the tests).
 */
export const cardCheck: FieldCheck = {
  check: (value, context) => {
    const given = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
    if (!given || typeof given.label !== 'string') return { value, issues: [{ path: '', message: 'A card is { label, size }' }] }
    const size = given.size ?? 1
    const issues: FieldCheckResult['issues'] = []
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > 3) issues.push({ path: 'size', message: 'A size is 1, 2 or 3' })
    const image = given.image && typeof given.image === 'object' && typeof (given.image as { mediaId?: unknown }).mediaId === 'string' ? { mediaId: (given.image as { mediaId: string }).mediaId } : undefined
    const card: ProbeCard = { label: given.label.trim(), size: typeof size === 'number' ? size : 1, ...(image ? { image } : {}) }
    if (context.mode === 'publish' && !card.label) issues.push({ path: 'label', message: 'A card needs a label' })
    return { value: card, issues }
  },
  empty: (): ProbeCard => ({ label: '', size: 1 }),
  changes: (before, after, { locale }): ValueChanges => {
    const old = asCard(before)
    const now = asCard(after)
    const keys = (['label', 'size', 'image'] as const).filter(key => JSON.stringify(old[key]) !== JSON.stringify(now[key]))
    if (!keys.length) return { changes: [], more: 0 }
    return {
      changes: [{ kind: 'changed', label: { message: 'Card' }, ...(now.label ? { excerpt: now.label } : {}), details: keys.map(key => ({ message: key })) }],
      more: 0,
      ...(locale ? { note: { message: `In ${locale}` } } : {})
    }
  }
}
