import { describe, expect, it } from 'vitest'
import {
  composite, contrastInModes, contrastRatio, isLargeText, meetsContrast, parseHex, relativeLuminance, resolveColor
} from './contrast'
import { siteStyles, valid } from './test-helpers'
import { hex, keyword, ref } from './values'

const color = (value: string) => parseHex(value)!

describe('contrast (WCAG 2.2)', () => {
  it('reads hex colours of every length', () => {
    expect(parseHex('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 })
    expect(parseHex('#0f172a')).toEqual({ r: 15, g: 23, b: 42, a: 1 })
    expect(parseHex('#0008')).toEqual({ r: 0, g: 0, b: 0, a: 0x88 / 255 })
    expect(parseHex('#00000080')!.a).toBeCloseTo(0.502, 3)
    expect(parseHex('red')).toBeNull()
    expect(parseHex('#12345')).toBeNull()
  })

  it('computes luminance and ratios as WCAG defines them', () => {
    expect(relativeLuminance(color('#000'))).toBe(0)
    expect(relativeLuminance(color('#fff'))).toBe(1)
    expect(contrastRatio(color('#000'), color('#fff'))).toBe(21)
    expect(contrastRatio(color('#fff'), color('#000'))).toBe(21)
    expect(contrastRatio(color('#777'), color('#777'))).toBe(1)
    // The well-known edge: #767676 on white passes AA, #777777 just fails.
    expect(contrastRatio(color('#767676'), color('#fff'))).toBeCloseTo(4.54, 2)
    expect(contrastRatio(color('#777777'), color('#fff'))).toBeCloseTo(4.48, 2)
    expect(meetsContrast(contrastRatio(color('#767676'), color('#fff')))).toBe(true)
    expect(meetsContrast(contrastRatio(color('#777777'), color('#fff')))).toBe(false)
  })

  it('draws a see-through foreground over its background, and a see-through background over the backdrop', () => {
    expect(composite(color('#00000080'), color('#fff'))).toMatchObject({ a: 1 })
    expect(contrastRatio(color('#00000000'), color('#fff'))).toBe(1)
    expect(contrastRatio(color('#000'), color('#00000000'))).toBe(21)
    expect(contrastRatio(color('#fff'), color('#00000000'), color('#000'))).toBe(21)
    const half = contrastRatio(color('#00000080'), color('#fff'))
    expect(half).toBeGreaterThan(3)
    expect(half).toBeLessThan(5)
  })

  it('applies the thresholds for text, large text, AAA and non-text parts', () => {
    expect(meetsContrast(4.5)).toBe(true)
    expect(meetsContrast(4.499)).toBe(false)
    expect(meetsContrast(3, { large: true })).toBe(true)
    expect(meetsContrast(6.9, { level: 'AAA' })).toBe(false)
    expect(meetsContrast(4.5, { level: 'AAA', large: true })).toBe(true)
    expect(meetsContrast(3, { nonText: true })).toBe(true)
    expect(isLargeText(24)).toBe(true)
    expect(isLargeText(19)).toBe(false)
    expect(isLargeText(19, true)).toBe(true)
  })
})

describe('contrast through variables, in every mode', () => {
  const styles = valid(siteStyles())

  it('resolves colours through variables per mode', () => {
    expect(resolveColor(styles, ref('surface'), 'light')).toEqual(color('#f8fafc'))
    expect(resolveColor(styles, ref('surface'), 'dark')).toEqual(color('#0f172a'))
    expect(resolveColor(styles, ref('gray-50'), 'dark')).toEqual(color('#f8fafc'))
    expect(resolveColor(styles, keyword('transparent'), 'light')).toMatchObject({ a: 0 })
    expect(resolveColor(styles, keyword('currentcolor'), 'light')).toBeNull()
    expect(resolveColor(styles, ref('missing'), 'light')).toBeNull()
    expect(resolveColor(styles, '#fff', 'light')).toEqual(color('#fff'))
  })

  it('gives the ratio in each mode, so a pair that only fails in dark mode is found', () => {
    const text = contrastInModes(styles, ref('text'), ref('surface'))
    expect(text.map(item => item.mode)).toEqual(['light', 'dark'])
    for (const item of text) expect(item.ratio!).toBeGreaterThan(15)

    // Light blue on the surface: fine on dark, fails on light.
    const sky = valid({ ...siteStyles(), variables: [{ ...siteStyles().variables[0]!, variables: [...siteStyles().variables[0]!.variables, { name: 'sky', type: 'color', values: { light: hex('#60a5fa'), dark: hex('#60a5fa') } }] }, siteStyles().variables[1]!] })
    const [light, dark] = contrastInModes(sky, ref('sky'), ref('surface'))
    expect(meetsContrast(light!.ratio!)).toBe(false)
    expect(meetsContrast(dark!.ratio!)).toBe(true)
  })

  it('says when a ratio cannot be known or is an assumption', () => {
    expect(contrastInModes(styles, keyword('currentcolor'), ref('surface'))[0]).toMatchObject({ ratio: null, exact: false })
    expect(contrastInModes(styles, hex('#000'), hex('#ffffff80'))[0]).toMatchObject({ exact: false })
    expect(contrastInModes(styles, hex('#000'), hex('#ffffff80'), { backdrop: '#000' })[0]!.ratio).toBeLessThan(21)
    expect(contrastInModes({ variables: [] }, '#000', '#fff')).toEqual([{ mode: 'light', ratio: 21, exact: true }])
  })
})
