import { describe, expect, it } from 'vitest'
import { issueText, reportRenderIssues } from '../src/issues.ts'

describe('render issues', () => {
  it('reads as one line: what, where and why, without data', () => {
    expect(issueText({ code: 'expression', nodeId: 'price', instance: 'card', place: 'attributes.href', error: 'url', path: 'entry.link' }))
      .toBe('[shade] render expression (node price, in card, attributes.href): url at entry.link')
    expect(issueText({ code: 'structure', reason: 'The tree cannot be read' })).toBe('[shade] render structure: The tree cannot be read')
  })

  it('tells each issue once, and nothing for a result without issues', () => {
    const lines: string[] = []
    const result = { issues: [{ code: 'widget' as const, nodeId: 'icon-once', reason: 'There is no icon "x"' }] }
    reportRenderIssues(result, line => lines.push(line))
    reportRenderIssues(result, line => lines.push(line))
    reportRenderIssues({}, line => lines.push(line))
    expect(lines).toEqual(['[shade] render widget (node icon-once): There is no icon "x"'])
  })
})
