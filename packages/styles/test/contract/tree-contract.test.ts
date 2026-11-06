import { describe, expect, it } from 'vitest'
// The node tree (decision 0014), read by path in this test only: styles name its class ids and node ids as strings,
// so this checks the two packages agree on them and on the attributes only renderers may write.
import { ClassId, NodeId, SCHEMA_VERSION, validateTree } from '../../../tree/src'
import { CLASS_ID, isName, isReserved, NODE_ID, RESERVED_CLASS_PREFIXES } from '../../src/names'
import { LOCAL_STYLE_ATTRIBUTE, MODE_ATTRIBUTE } from '../../src/serialize'
import { siteStyles } from '../testing/helpers'
import { validateStyles } from '../../src/validate'

const SAMPLES = ['card', 'Card_2', '2col', '-x', '--wide', 'a'.repeat(64), '', 'a b', 'a.b', 'a{', 'é', 'constructor', '__proto__', 'toString', 'prototype', 'a'.repeat(65)]

describe('styles and the node tree agree', () => {
  it('on what a class id and a node id are', () => {
    for (const sample of SAMPLES) {
      expect(isName(sample, CLASS_ID), sample).toBe(ClassId.safeParse(sample).success)
      expect(isName(sample, NODE_ID), sample).toBe(NodeId.safeParse(sample).success)
    }
  })

  it('except that styles keep SHADE\'s prefixes: a tree may name a class shade-consent, styles never define one', () => {
    for (const id of ['shade-consent', 'shade-hero', 'site-footer']) {
      expect(ClassId.safeParse(id).success, id).toBe(true)
      expect(isName(id, CLASS_ID), id).toBe(true)
      expect(isReserved(id, RESERVED_CLASS_PREFIXES), id).toBe(true)
      const styles = siteStyles()
      styles.classes.push({ id, name: 'Reserved', rules: [] })
      expect(validateStyles(styles).ok, id).toBe(false)
    }
    // A node may still carry such a class (a renderer's own); it just gets no styles from here.
    expect(validateTree({ version: SCHEMA_VERSION, nodes: [{ id: 'n1', type: 'element', tag: 'div', classes: ['shade-consent'] }] }).ok).toBe(true)
  })

  it('on the attributes only renderers write: an editor can set neither, nor a raw class', () => {
    for (const name of [LOCAL_STYLE_ATTRIBUTE, MODE_ATTRIBUTE, 'class', 'style']) {
      const result = validateTree({
        version: SCHEMA_VERSION,
        nodes: [{ id: 'n1', type: 'element', tag: 'div', attributes: { [name]: { kind: 'literal', value: 'hero01' } } }]
      })
      expect(result.ok, name).toBe(false)
    }
  })
})
