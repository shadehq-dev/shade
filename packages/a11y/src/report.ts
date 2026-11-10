import type { AccessibilityIssue, AccessibilityReport, NodeLocation } from './model.ts'
import { RULES, type RuleId } from './rules.ts'

/*
 * Collecting issues: each is kept once (the same rule, node, language, mode and message), with how many times it
 * occurs on the rendered page, so a component used ten times with an image without alt text reads as one issue with
 * ten occurrences, not ten. The report lists them in document order, at most `maxIssues` of each severity, the last
 * saying how many more there were.
 */

/** What an issue is attached to: a node's location and its place in document order. */
export interface Anchor {
  ref: NodeLocation
  order: number
}

export type IssueDetails = Partial<Pick<AccessibilityIssue, 'language' | 'mode' | 'breakpoint' | 'container' | 'state' | 'ratio' | 'required' | 'related'>>

/** At most this many characters of an editor's text are quoted in a message. */
export const MAX_QUOTE = 40

/** An editor's text for a message: on one line, at most `MAX_QUOTE` characters, in quotes. */
export function quote(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return `"${line.length > MAX_QUOTE ? `${line.slice(0, MAX_QUOTE - 1)}…` : line}"`
}

export class Reporter {
  private readonly issues = new Map<string, { issue: AccessibilityIssue, order: number }>()
  private sequence = 0

  add(rule: RuleId, anchor: Anchor | null, message: string, details: IssueDetails = {}): void {
    const ref = anchor?.ref
    const key = JSON.stringify([rule, ref?.treeId, ref?.nodeId, details.language, details.mode, details.breakpoint, details.container, details.state, message])
    const known = this.issues.get(key)
    if (known) {
      known.issue.occurrences++
      return
    }
    const issue: AccessibilityIssue = {
      rule,
      severity: RULES[rule].severity,
      message,
      ...(ref ? { treeId: ref.treeId, nodeId: ref.nodeId, ...(ref.component ? { component: ref.component } : {}) } : {}),
      instances: ref?.instances ?? [],
      ...Object.fromEntries(Object.entries(details).filter(([, value]) => value !== undefined)),
      occurrences: 1
    }
    this.issues.set(key, { issue, order: anchor ? anchor.order : -1 - this.sequence++ })
  }

  get errorCount(): number {
    let count = 0
    for (const { issue } of this.issues.values()) if (issue.severity === 'error') count++
    return count
  }

  report(maxIssues: number): AccessibilityReport {
    const sorted = [...this.issues.values()].sort((a, b) => a.order - b.order).map(entry => entry.issue)
    const cap = (list: AccessibilityIssue[], what: string): AccessibilityIssue[] => {
      if (list.length <= maxIssues) return list
      const more: AccessibilityIssue = {
        rule: 'truncated',
        // Left-out errors still block publishing; left-out warnings don't, so this one is a warning among warnings.
        severity: list[0]!.severity,
        message: `${list.length - maxIssues} more ${what} are not listed; fix these first`,
        instances: [],
        occurrences: 1
      }
      return [...list.slice(0, maxIssues), more]
    }
    return {
      errors: cap(sorted.filter(issue => issue.severity === 'error'), 'errors'),
      warnings: cap(sorted.filter(issue => issue.severity === 'warning'), 'warnings')
    }
  }
}
