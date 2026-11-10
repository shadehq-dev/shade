import type { StyleSheet } from '../../src/model.ts'
import { validateStyles } from '../../src/validate.ts'
import { hex, keyword, px, ref, rem } from '../../src/values.ts'

/** A small but complete site: two breakpoints, a container query, light and dark colours, classes and local styles. */
export function siteStyles(): StyleSheet {
  return {
    version: 1,
    base: 'desktop-first',
    breakpoints: [{ id: 'mobile', label: 'Mobile', width: 767 }, { id: 'tablet', label: 'Tablet', width: 991 }],
    containers: [{ id: 'card-wide', label: 'Wide card', container: 'card-grid', minWidth: 480 }],
    fluid: { minViewport: 375, maxViewport: 1440 },
    variables: [{
      id: 'colors',
      label: 'Colours',
      modes: ['light', 'dark'],
      variables: [
        { name: 'gray-50', type: 'color', values: { light: hex('#F8FAFC') } },
        { name: 'gray-900', type: 'color', values: { light: hex('#0f172a') } },
        { name: 'brand', type: 'color', values: { light: hex('#2563eb'), dark: hex('#60a5fa') } },
        { name: 'surface', type: 'color', values: { light: ref('gray-50'), dark: ref('gray-900') } },
        { name: 'text', type: 'color', values: { light: ref('gray-900'), dark: ref('gray-50') } }
      ]
    }, {
      id: 'sizes',
      modes: ['light'],
      variables: [
        { name: 'space-m', type: 'size', values: { light: rem(1.5) } },
        { name: 'heading', type: 'size', values: { light: { kind: 'fluid', min: rem(2), max: rem(3.5) } } },
        { name: 'radius-m', type: 'radius', values: { light: px(8) } },
        { name: 'font-body', type: 'font', values: { light: { kind: 'font', families: ['Inter', 'system-ui', 'sans-serif'] } } },
        { name: 'shadow-s', type: 'shadow', values: { light: { kind: 'shadow', layers: [{ x: px(0), y: px(1), blur: px(2), color: hex('#0000001a') }] } } },
        { name: 'weight-bold', type: 'number', values: { light: { kind: 'number', value: 700 } } },
        { name: 'one', type: 'number', values: { light: { kind: 'number', value: 1 } } }
      ]
    }],
    classes: [{
      id: 'card-grid',
      name: 'Card grid',
      container: 'inline-size',
      rules: [{ declarations: { 'display': keyword('grid'), 'row-gap': ref('space-m') } }]
    }, {
      id: 'card',
      name: 'Card',
      rules: [
        { declarations: { 'background-color': ref('surface'), 'color': ref('text'), 'padding-top': ref('space-m'), 'border-top-left-radius': ref('radius-m') } },
        { breakpoint: 'mobile', declarations: { 'padding-top': rem(1) } },
        { container: 'card-wide', declarations: { 'padding-top': rem(2) } },
        { state: 'hover', declarations: { 'box-shadow': ref('shadow-s') } }
      ]
    }, {
      id: 'button',
      name: 'Button',
      rules: [
        { declarations: { 'background-color': ref('brand'), 'color': hex('#fff'), 'font-weight': ref('weight-bold') } },
        { breakpoint: 'tablet', declarations: { 'background-color': hex('#1d4ed8') } },
        { state: 'hover', declarations: { 'background-color': hex('#1e40af') } },
        { state: 'focus', declarations: { color: hex('#e0e7ff') } },
        { state: 'focus-visible', declarations: { 'outline-style': keyword('solid'), 'outline-color': ref('brand'), 'outline-width': px(2) } },
        { state: 'disabled', declarations: { opacity: { kind: 'number', value: 0.5 } } },
        { pseudo: 'after', declarations: { content: { kind: 'string', value: '→' } } }
      ]
    }],
    local: {
      'page-1': {
        hero01: { rules: [{ declarations: { 'background-color': hex('#ffffff'), 'font-size': ref('heading') } }, { breakpoint: 'mobile', declarations: { 'font-size': rem(1.75) } }] }
      }
    }
  }
}

/** Validated styles, or a thrown error listing the issues: for tests that need styles to be valid. */
export function valid(styles: unknown): StyleSheet {
  const result = validateStyles(styles)
  if (!result.ok) throw new Error(`Invalid styles: ${JSON.stringify(result.issues, null, 2)}`)
  return result.styles
}

/** `styles` with one class's rules replaced, for tests about one declaration. */
export function withDeclarations(declarations: Record<string, unknown>, rule: Record<string, unknown> = {}): StyleSheet {
  const styles = siteStyles()
  styles.classes.push({ id: 'probe', name: 'Probe', rules: [{ ...rule, declarations } as never] })
  return styles
}
