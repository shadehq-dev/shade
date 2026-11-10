import { describe, expect, it } from 'vitest'
import { SVG_ELEMENTS, SVG_LINK_ATTRIBUTES, svgAnimatableAttribute, svgAttributeAllowed } from '../src/index.ts'

/*
 * The allow-list itself; what an upload passes as a whole (the XML reader on top of it) is tested in
 * shade/test/features/media/server/svg.test.ts.
 */
describe('the SVG allow-list', () => {
  it('has no element that loads or runs anything', () => {
    for (const element of ['script', 'foreignObject', 'iframe', 'embed', 'object', 'a', 'cursor', 'font-face', 'color-profile']) {
      expect(Object.hasOwn(SVG_ELEMENTS, element)).toBe(false)
    }
  })

  it('allows an element its own attributes, the global and presentation ones and data-*, case-sensitive', () => {
    expect(svgAttributeAllowed('svg', 'viewBox')).toBe(true)
    expect(svgAttributeAllowed('svg', 'viewbox')).toBe(false)
    expect(svgAttributeAllowed('rect', 'aria-label')).toBe(true)
    expect(svgAttributeAllowed('path', 'fill')).toBe(true)
    expect(svgAttributeAllowed('g', 'data-name')).toBe(true)
    expect(svgAttributeAllowed('circle', 'd')).toBe(false)
    expect(svgAttributeAllowed('rect', 'onclick')).toBe(false)
  })

  it('never lets an animation change a link, a style or an event', () => {
    for (const name of [...SVG_LINK_ATTRIBUTES, 'style', 'onload', 'xml:space']) expect(svgAnimatableAttribute(name)).toBe(false)
    expect(svgAnimatableAttribute('fill')).toBe(true)
    expect(svgAnimatableAttribute('cx')).toBe(true)
    expect(svgAnimatableAttribute('href')).toBe(false)
  })
})
