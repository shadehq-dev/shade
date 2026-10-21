import '../../../blocks'
import { describe, expect, it } from 'vitest'
import { setRuntimeBlocks } from '../../../blocks/registry'
import { expandTemplate } from '../../../blocks/templates'
import type { BlockNode } from '../../../blocks/types'
import { validateBlockTree } from '../../../blocks/validate'
import { SandboxBlock } from '../shared/untrusted'
import { pluginBlockDefinition, pluginBlockIssues } from './plugin-blocks'

/** A pricing card: a heading and text in a CTA block, from three fields. */
const card = SandboxBlock.parse({
  name: 'price-card',
  label: 'Price card',
  icon: 'i-lucide-tag',
  fields: [
    { kind: 'text', name: 'plan', label: 'Plan', required: true },
    { kind: 'number', name: 'price', label: 'Price', defaultValue: 10 },
    { kind: 'link', name: 'signUp', label: 'Sign-up link' }
  ],
  template: [{
    id: 'cta',
    type: 'cta',
    variant: 'card',
    props: { headline: '{{plan}}', body: 'Only € {{price}} a month', primaryLabel: 'Sign up', primaryLink: { $field: 'signUp' }, secondaryLabel: '', secondaryLink: null }
  }]
})

describe('blocks built from existing blocks (decision 0007)', () => {
  it('fills a template in with the block\'s values, under ids of its own', () => {
    const node = { id: 'b1', type: 'shop.price-card', props: { plan: 'Pro', price: 25, signUp: { kind: 'url', url: 'https://example.com', newTab: false } } } as unknown as BlockNode
    const [cta] = expandTemplate(node, card.template as BlockNode[])
    expect(cta).toMatchObject({ id: 'b1-0', type: 'cta', props: { headline: 'Pro', body: 'Only € 25 a month', primaryLink: { kind: 'url', url: 'https://example.com' } } })
    // Missing values: empty text, null for whole values.
    expect(expandTemplate({ id: 'b2', type: 'x', props: {} } as unknown as BlockNode, card.template as BlockNode[])[0]!.props).toMatchObject({ headline: '', primaryLink: null })
  })

  it('makes a block definition whose props are its fields', () => {
    const definition = pluginBlockDefinition('shop', card)
    expect(definition).toMatchObject({ type: 'shop.price-card', label: 'Price card', icon: 'i-lucide-tag', defaultProps: { plan: '', price: 10, signUp: null } })
    expect(definition.fields.map(field => [field.kind, field.name])).toEqual([['text', 'plan'], ['number', 'price'], ['link', 'signUp']])
    expect(definition.props.safeParse({ plan: 'Pro', price: 25, signUp: null }).success).toBe(true)
    expect(definition.props.safeParse({ plan: '', price: 25, signUp: null }).success).toBe(false)
    expect(definition.props.safeParse({ plan: 'Pro', price: 25, signUp: null, extra: 1 }).success).toBe(false)
  })

  it('accepts a valid template', () => {
    expect(pluginBlockIssues([card])).toEqual([])
  })

  it('refuses templates with other blocks than built-in ones, unknown fields, or invalid props', () => {
    const broken = (template: unknown[], fields: unknown[] = card.fields) => SandboxBlock.parse({ ...card, fields, template })
    expect(pluginBlockIssues([broken([{ id: 'a', type: 'shop.other', props: {} }])])[0]?.message).toBe('"shop.other" is not a built-in block')
    expect(pluginBlockIssues([broken([{ id: 'a', type: 'form', props: { formId: null } }])]).map(issue => issue.message)).toContain('Form cannot be used in a block built from existing blocks')
    expect(pluginBlockIssues([broken([{ ...card.template[0] as object, props: { headline: '{{nope}}', body: '', primaryLabel: 'Go', primaryLink: null, secondaryLabel: '', secondaryLink: null } }])])[0]?.message).toBe('{{nope}} names no field of Price card')
    expect(pluginBlockIssues([broken([{ ...card.template[0] as object, props: { headline: '{{signUp}}', body: '', primaryLabel: 'Go', primaryLink: null, secondaryLabel: '', secondaryLink: null } }])])[0]?.message).toContain('is a link field')
    // The CTA needs a headline: an empty one in the template is reported where it is.
    const issues = pluginBlockIssues([broken([{ ...card.template[0] as object, props: { headline: '', body: '', primaryLabel: 'Go', primaryLink: null, secondaryLabel: '', secondaryLink: null } }])])
    expect(issues[0]?.path).toMatch(/^blocks\.0\.template\.0\.props\.headline/)
  })

  it('is a block type pages may hold once it is registered, and only then', () => {
    const definition = pluginBlockDefinition('shop', card)
    const page = [{ id: 'b1', type: definition.type, props: { plan: 'Pro', price: 25, signUp: null } }]
    expect(validateBlockTree(page).ok).toBe(false)
    setRuntimeBlocks([definition])
    try {
      expect(validateBlockTree(page)).toMatchObject({ ok: true, tree: [{ type: 'shop.price-card', variant: 'default' }] })
    } finally {
      setRuntimeBlocks([])
    }
  })
})
