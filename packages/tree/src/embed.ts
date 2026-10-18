/*
 * A raw HTML embed (editor plan rule 1): the one node whose content is HTML an editor writes, for what no element or
 * component covers (a map, a booking widget's snippet). Three lines of defence:
 * 1. **A separate permission.** `validateTree` refuses every embed unless it is told the saver may embed
 *    (`embeds: true`); which role holds that permission, and keeping an unchanged embed when someone without it
 *    saves, is editor plan C6's.
 * 2. **A first check when saved** (`embedProblem`, here): a size limit, and no `<script`, no `on…=` event handler
 *    attribute, no `javascript:` or `vbscript:` URL and no `srcdoc`, anywhere in the string. It is a tripwire for the
 *    obvious, not a sanitiser: HTML can hide script in ways no pattern catches.
 * 3. **The sanitiser when rendered** (B4's): every renderer passes the HTML through an allow-list sanitiser before it
 *    reaches the page, removing what (2) can't see (`base`, `meta`, `object`, form actions, styles, encoded URLs).
 */

/** The most characters one embed holds. */
export const MAX_EMBED = 20_000

const SCRIPT_TAG = /<\s*\/?\s*script/i
/** An attribute whose name starts with `on`, after whitespace, a slash or a quote, as browsers read it (`<svg/onload=`). */
const EVENT_ATTRIBUTE = /[\s"'/]on[a-z]+\s*=/i
const SCRIPT_URL = /(?:java|vb)script\s*:/i
const SRCDOC = /[\s"'/]srcdoc\s*=/i

/** Why `html` may not be stored as an embed, or null (the first check; the renderers' sanitiser still runs). */
export function embedProblem(html: string): string | null {
  if (html.length > MAX_EMBED) return `An embed may hold at most ${MAX_EMBED} characters`
  if (SCRIPT_TAG.test(html)) return 'An embed cannot contain scripts'
  if (EVENT_ATTRIBUTE.test(html)) return 'An embed cannot contain event handler attributes (on…)'
  if (SCRIPT_URL.test(html)) return 'An embed cannot contain javascript: or vbscript: URLs'
  if (SRCDOC.test(html)) return 'An embed cannot contain srcdoc'
  return null
}
