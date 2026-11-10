import type { RenderIssue } from './resolve.ts'

/*
 * What a render left out and why (`RenderResult.issues`, review rendering 16), told to whoever runs the site: every
 * renderer's `ShadeTree` reports them on the server. An issue holds no data values (decision 0019), only where it is
 * and why. No imports: the islands' entry exports it with the rest.
 */

/** An issue as one line: its code, where it is (node, component instances, island, place) and why. */
export function issueText(issue: RenderIssue): string {
  const where = [
    issue.nodeId ? `node ${issue.nodeId}` : '',
    issue.instance ? `in ${issue.instance}` : '',
    issue.island ? `island ${issue.island}` : '',
    issue.place ?? ''
  ].filter(Boolean).join(', ')
  const why = issue.reason ?? [issue.error, issue.path].filter(Boolean).join(' at ')
  return `[shade] render ${issue.code}${where ? ` (${where})` : ''}${why ? `: ${why}` : ''}`
}

/** The lines told so far: a page left broken is told once, not on every request. */
const told = new Set<string>()
const MAX_TOLD = 1000

/**
 * Tells each of a render's issues once per process, on the server only (`log`, default `console.warn`): in the
 * browser the server already said it. A result without issues (a copy that went through a framework) says nothing.
 */
export function reportRenderIssues(result: { issues?: readonly RenderIssue[] | undefined }, log: (line: string) => void = console.warn): void {
  if (typeof window !== 'undefined' || !result.issues?.length) return
  for (const issue of result.issues) {
    const line = issueText(issue)
    if (told.has(line)) continue
    if (told.size >= MAX_TOLD) told.clear()
    told.add(line)
    log(line)
  }
}
