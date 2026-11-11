import { icons } from '@iconify-json/lucide'

/*
 * Icons (`shade:icon`, the site's header and footer as trees): Lucide's icons, inlined as SVG when the page renders on
 * the server, so nothing loads in the visitor's browser. The SVG is the icon set's own, never anything a tree holds: a
 * tree names an icon (`mail`, or `i-lucide-mail` as the admin's pickers write it), and its accessible name is escaped
 * text. Not in the islands' runtime: in a client island the server writes the SVG into the template, and the DOM
 * patcher rebuilds it from SVG's own elements and attributes (`dom/patch.ts`), never as HTML.
 */

/** An icon's name as a tree gives it: `i-lucide-mail` or `mail`, Lucide's own names (aliases followed). */
const keyOf = (name: string) => name.replace(/^i-lucide-/, '')

/** Whether Lucide has an icon of this name. */
export function isIconName(name: string): boolean {
  const key = keyOf(name)
  return /^[a-z0-9-]{1,64}$/.test(key) && (Object.hasOwn(icons.icons, key) || Object.hasOwn(icons.aliases ?? {}, key))
}

const escapeAttribute = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * The icon `name` as an SVG element, `1em` square in the text's colour: decorative (hidden from assistive technology)
 * unless it has a `label`, then an image with that name. Null for a name Lucide doesn't have.
 */
export function iconSvg(name: string, label?: string): string | null {
  if (!isIconName(name)) return null
  const key = keyOf(name)
  const icon = Object.hasOwn(icons.icons, key) ? icons.icons[key]! : icons.icons[icons.aliases![key]!.parent]!
  const width = icon.width ?? icons.width ?? 24
  const height = icon.height ?? icons.height ?? 24
  const named = label ? `role="img" aria-label="${escapeAttribute(label)}"` : 'aria-hidden="true"'
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="1em" height="1em" class="shade-icon" ${named}>${icon.body}</svg>`
}
