import type { TreeNode } from '@shadestack/tree'
import type { bound, literal } from '@shadestack/tree/build'
import { binary, call, el, lit, not, path, show, when, words } from '@shadestack/tree/build'
import { kw, num, px, radius, rem, sides, stack, style, v } from '@shadestack/styles/build'

/*
 * The building blocks of a plugin's starter components (SHADE's own starters and those the shop and the booking plugin
 * give the website editor): the formulas, nodes and theme styles they all write the same way. Part of
 * `@shadestack/plugin-sdk/build`.
 */

/** A text in the two languages SHADE's admin speaks. */
export type StarterWords = { en: string, nl: string }
/** What a formula builder takes as an operand. */
export type StarterExpression = Parameters<typeof binary>[1]
/** A node attribute's value: a literal or a binding. */
export type StarterValue = ReturnType<typeof literal> | ReturnType<typeof bound>
/** Declarations of an element's own style. */
export type StyleDeclarations = Parameters<typeof style>[0]

// ─── formulas, as the tree stores them ─────────────────────────────────────────────────────────────────────────────

/** Whether the text state `state` is `status`. */
export const stateIs = (state: string, status: string) => binary('==', path('state', state), lit(status))
/** A value that may be nothing, as on/off: nothing is off. */
export const asFlag = (expression: StarterExpression) => binary('??', expression, lit(false))

// ─── nodes ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The `callRoute` action builder of `plugin`: a call to one of its own public routes. */
export const routeCall = (plugin: string) => (method: 'GET' | 'POST', route: string, extra: Record<string, unknown> = {}) => ({ action: 'callRoute', plugin, route, method, ...extra })

/** A labelled field: its words, then its control. */
export const labelledField = (id: string, label: StarterWords, control: TreeNode): TreeNode => el(id, 'label', [el(`${id}-words`, 'span', [words(`${id}-text`, label)]), control])

/** What an output shows for each of a call's outcomes, kept in the text state `state`: words, a formula or nodes. */
export const outcomes = (id: string, state: string, texts: Record<string, StarterWords | StarterExpression | TreeNode[]>): TreeNode =>
  el(id, 'output', Object.entries(texts).map(([status, text]) => when(`${id}-${status}`, stateIs(state, status),
    Array.isArray(text) ? text : 'en' in text ? [words(`${id}-${status}-text`, text as StarterWords)] : [show(`${id}-${status}-text`, text as StarterExpression)])))

/** A headline and an intro (the `headline` and `intro` properties), each shown when filled in. */
export const introHead = (prefix: string): TreeNode => el(`${prefix}-head`, 'div', [
  when(`${prefix}-headline-if`, not(call('isEmpty', path('props', 'headline'))), [el(`${prefix}-headline`, 'h2', [show(`${prefix}-headline-text`, path('props', 'headline'))])]),
  when(`${prefix}-intro-if`, not(call('isEmpty', path('props', 'intro'))), [el(`${prefix}-intro`, 'p', [show(`${prefix}-intro-text`, path('props', 'intro'))])])
])

// ─── styles, from the theme's variables ─────────────────────────────────────────────────────────────────────────────

/** A one pixel border in the theme's border colour, on every side or on the bottom only. */
export const themeBorder = (bottomOnly = false): StyleDeclarations => Object.fromEntries((bottomOnly ? ['bottom'] : ['top', 'right', 'bottom', 'left']).flatMap(side => [
  [`border-${side}-width`, px(1)], [`border-${side}-style`, kw('solid')], [`border-${side}-color`, v('color-border')]
]))
/** A heading's type: the theme's heading font at its size variable (`text-3xl`). */
export const themeHeading = (size: string): StyleDeclarations => ({ 'font-family': v('font-heading'), 'font-size': v(size), 'line-height': num(1.15), 'text-wrap': kw('balance') })
/** A form control: padding, border, rounded corners and the base text size. */
export const themeControl = (): StyleDeclarations => ({ ...sides('padding', v('space-2'), v('space-3')), ...themeBorder(), ...radius(v('radius')), 'font-size': v('text-base') })
/** A button: on the theme's primary colour, or outlined. */
export const themeButton = (primary: boolean): StyleDeclarations => ({
  ...sides('padding', v('space-2'), v('space-4')),
  ...radius(v('radius')),
  'font-weight': num(600),
  ...(primary ? { 'background-color': v('color-primary'), 'color': v('color-primary-contrast') } : themeBorder())
})
/** The own styles of `introHead(prefix)`'s nodes, by node id. */
export const themeIntroStyles = (prefix: string) => ({
  [`${prefix}-head`]: style({ ...stack('space-3'), 'max-width': rem(48) }),
  [`${prefix}-headline`]: style(themeHeading('text-3xl')),
  [`${prefix}-intro`]: style({ 'color': v('color-muted'), 'font-size': v('text-lg') })
})
