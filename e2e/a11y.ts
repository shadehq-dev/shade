import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'

/**
 * Checks the page against WCAG 2.1 A and AA with axe (decision 0016) and fails with a readable list of what is
 * wrong: the rule, how many elements, and the first few selectors. `exclude` leaves out parts we do not own.
 */
export async function expectAccessible(page: Page, options: { exclude?: string[] } = {}): Promise<void> {
  // The admin is a single-page app: it sets the page's language and title once it has mounted, which under load can
  // be after the network went quiet. Checked before that, every screen lacks both.
  await page.waitForFunction('!!document.documentElement.lang && !!document.title')
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
  for (const selector of options.exclude ?? []) builder = builder.exclude(selector)
  const { violations } = await builder.analyze()
  const report = violations.map(violation =>
    `${violation.id} (${violation.impact}): ${violation.help} — ${violation.nodes.length}× ${violation.nodes.slice(0, 3).map(node => node.target.join(' ')).join(', ')}${violation.nodes[0]?.any[0]?.message ? ` (${violation.nodes[0].any[0].message})` : ''}`)
  expect(report, `Accessibility problems on ${page.url()}`).toEqual([])
}
