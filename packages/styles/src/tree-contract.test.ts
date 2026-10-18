import { describe, expect, it } from 'vitest'
// The node tree (decision 0060), read by path in this test only: styles name its class ids and node ids as strings,
// so this checks the two packages agree on them and on the attributes only renderers may write.
import { ClassId, NodeId, SCHEMA_VERSION, validateTree } from '../../tree/src'
import { CLASS_ID, isName, NODE_ID } from './names'
import { LOCAL_STYLE_ATTRIBUTE, MODE_ATTRIBUTE } from './serialize'

const SAMPLES = ['card', 'Card_2', '2col', '-x', '--wide', 'a'.repeat(64), '', 'a b', 'a.b', 'a{', 'é', 'constructor', '__proto__', 'toString', 'prototype', 'a'.repeat(65)]

describe('styles and the node tree agree', () => {
  it('on what a class id and a node id are', () => {
    for (const sample of SAMPLES) {
      expect(isName(sample, CLASS_ID), sample).toBe(ClassId.safeParse(sample).success)
      expect(isName(sample, NODE_ID), sample).toBe(NodeId.safeParse(sample).success)
    }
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
