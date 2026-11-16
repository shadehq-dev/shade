import type { SearchHighlight } from '@shadestack/client'

/** A search highlight's text in parts, the matched ranges marked: the page writes them escaped, never as HTML. */
export function highlightParts(highlight: SearchHighlight): { text: string, mark: boolean }[] {
  const out: { text: string, mark: boolean }[] = []
  let at = 0
  for (const [from, to] of [...highlight.ranges].sort((a, b) => a[0] - b[0])) {
    const start = Math.max(from, at)
    if (to <= start) continue
    if (start > at) out.push({ text: highlight.text.slice(at, start), mark: false })
    out.push({ text: highlight.text.slice(start, to), mark: true })
    at = to
  }
  out.push({ text: highlight.text.slice(at), mark: false })
  return out.filter(part => part.text)
}
