import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'

export interface AccessibleOptions {
  /** Parts of the page we do not own, left out of the scan. */
  exclude?: string[]
  /**
   * Rules switched off for this one check, each with the reason why (a one-line note the report and the review read).
   * Only for a real fix too big for now: name it as a follow-up where the check is.
   */
  disable?: Record<string, string>
}

/**
 * Checks the page against WCAG 2.1 A and AA with axe (decision 0015 point 44) and fails on any violation, with a
 * readable list of what is wrong: the rule, its impact, how many elements, the first few selectors and why.
 */
export async function expectAccessible(page: Page, options: AccessibleOptions = {}): Promise<void> {
  // The admin is a single-page app: it sets the page's language and title once it has mounted, which under load can
  // be after the network went quiet. Checked before that, every screen lacks both.
  await page.waitForFunction('!!document.documentElement.lang && !!document.title')
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
  for (const selector of options.exclude ?? []) builder = builder.exclude(selector)
  const disabled = Object.entries(options.disable ?? {})
  for (const [rule, reason] of disabled) {
    if (!reason.trim()) throw new Error(`expectAccessible: say why the rule ${rule} is disabled`)
  }
  if (disabled.length) builder = builder.disableRules(disabled.map(([rule]) => rule))
  const { violations } = await builder.analyze()
  const report = violations.map((violation) => {
    const first = violation.nodes[0]
    const why = first ? [...first.any, ...first.all, ...first.none].map(check => check.message).filter(Boolean)[0] : undefined
    const where = violation.nodes.slice(0, 3).map(node => node.target.join(' ')).join(', ')
    return `${violation.id} (${violation.impact}): ${violation.help} — ${violation.nodes.length}× ${where}${why ? ` (${why})` : ''}`
  })
  expect(report, `Accessibility problems on ${page.url()}`).toEqual([])
}
