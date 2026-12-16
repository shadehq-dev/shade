import { expect, test } from '../test.ts'
import { expectAccessible } from '../a11y.ts'

/*
 * Settings, Updates (decision 0004 point 6, batch UP1): the update notice while it is off (batch UP3), the update
 * history the instance recorded when it started and migrated, and the preview of an update from a release file an admin chooses. The file here is one this test writes:
 * a later SHADE with one more migration and a step. What the preview finds in the database (modules left out, data
 * migrations open) is proven on Postgres (`shade/test/modules/operations/upgrades/server/preview.test.ts`).
 */
test('shows the update history and previews an update from a release file', async ({ page }) => {
  await page.goto('/settings#updates')
  const card = page.getByTestId('upgrades')
  await expect(card).toContainText('Updates')
  // No update feed is set on the test instance, the default: the notice says so, and nobody is asked (batch UP3).
  await expect(card.getByTestId('upgrades-notice')).toContainText('Update notices are off')
  // The start that migrated the test instance's database.
  await expect(card.getByTestId('upgrades-history').locator('li').first()).toContainText('database change')

  const release = {
    format: 1,
    shade: '9.0.0',
    migrations: [{ tag: '9999_later', when: 4_102_444_800_000, note: 'A column `later`' }],
    steps: [{ version: '9.0.0', steps: [{ text: 'Set SHADE_LATER before updating.' }] }]
  }
  await card.getByTestId('upgrades-file').setInputFiles({ name: 'shade-9.0.0.release.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(release)) })
  const preview = card.getByTestId('upgrades-preview')
  await expect(preview.getByTestId('upgrades-preview-versions')).toHaveText(/SHADE \S+ to 9\.0\.0/)
  await expect(preview.getByTestId('upgrades-preview-steps')).toContainText('9.0.0: Set SHADE_LATER before updating.')
  await expect(preview.getByTestId('upgrades-preview-migrations')).toContainText('9999_later: A column `later`')
  await expect(preview.getByTestId('upgrades-preview-ready')).toBeVisible()
  await expectAccessible(page)

  // Anything else is refused, and the preview shown stays as it was.
  await card.getByTestId('upgrades-file').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{ "format": 9 }') })
  await expect(page.getByText('The update could not be previewed', { exact: true })).toBeVisible()
  await expect(preview.getByTestId('upgrades-preview-versions')).toHaveText(/to 9\.0\.0/)
})
