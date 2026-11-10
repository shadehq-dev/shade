import type { Declarations, LocalStyle, StyleRule } from './model.ts'
import type { KeywordValue, LengthValue, NumberValue, StyleValue, VarValue } from './values.ts'

/*
 * `@shadestack/styles/build`: short builders for styles written in code (review rendering 3), the starter components
 * plugins give and tests. Values are built as the styles store them; `validateStyles` checks what was built.
 */

/** A variable of the site's styles (`var(--color-text)`): `v('color-text')`. */
export const v = (name: string): VarValue => ({ kind: 'var', name })
export const kw = (value: string): KeywordValue => ({ kind: 'keyword', value })
export const num = (value: number): NumberValue => ({ kind: 'number', value })
export const px = (value: number): LengthValue => ({ kind: 'length', value, unit: 'px' })
export const rem = (value: number): LengthValue => ({ kind: 'length', value, unit: 'rem' })
export const em = (value: number): LengthValue => ({ kind: 'length', value, unit: 'em' })
export const ch = (value: number): LengthValue => ({ kind: 'length', value, unit: 'ch' })
export const pct = (value: number): LengthValue => ({ kind: 'length', value, unit: '%' })
export const fr: LengthValue = { kind: 'length', value: 1, unit: 'fr' }

/** `repeat(auto-fit, minmax(<min>rem, 1fr))`: as many columns as fit, none narrower than `min`. */
export const fit = (min: number): StyleValue => ({ kind: 'tracks', repeat: 'auto-fit', tracks: [{ kind: 'minmax', min: rem(min), max: fr }] }) as StyleValue
/** `repeat(<count>, 1fr)`. */
export const columns = (count: number): StyleValue => ({ kind: 'tracks', repeat: count, tracks: [fr] }) as StyleValue

/** An element's own style: `declarations`, then any more rules (a state, a breakpoint). */
export const style = (declarations: Declarations, ...more: StyleRule[]): LocalStyle => ({ rules: [{ declarations }, ...more] })

/** The same padding or margin on two sides each: `block` above and below, `inline` left and right. */
export const sides = (prefix: 'padding' | 'margin', block: StyleValue, inline: StyleValue = block): Declarations =>
  ({ [`${prefix}-top`]: block, [`${prefix}-bottom`]: block, [`${prefix}-left`]: inline, [`${prefix}-right`]: inline })

/** The same radius on every corner. */
export const radius = (value: StyleValue): Declarations =>
  ({ 'border-top-left-radius': value, 'border-top-right-radius': value, 'border-bottom-right-radius': value, 'border-bottom-left-radius': value })

/** A grid whose rows and columns are `gap` apart (a spacing variable's name). */
export const stack = (gap: string): Declarations => ({ 'display': kw('grid'), 'row-gap': v(gap), 'column-gap': v(gap) })

/** A row that wraps, its items centred, `gap` apart (a spacing variable's name). */
export const row = (gap: string): Declarations => ({ 'display': kw('flex'), 'flex-wrap': kw('wrap'), 'align-items': kw('center'), 'row-gap': v(gap), 'column-gap': v(gap) })
