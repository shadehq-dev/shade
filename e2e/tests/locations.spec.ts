import { expect, test } from '../test.ts'
import { expectAccessible } from '../a11y.ts'

/*
 * Locations (decision 0002 point 21.3): an admin adds the business's address, which becomes the main location; a
 * postcode that is not its country's is refused on its field; a second location is made the main one, and removing
 * it makes the first main again. The rules themselves are tested in `shade/test/business/locations/`.
 */
test('adds the business\'s locations, checks the postcode, and keeps one main location', async ({ page }) => {
  const stamp = Date.now()
  // Other specs may have added locations: start from none.
  for (const location of await (await page.request.get('/api/locations')).json() as { id: string }[]) {
    expect((await page.request.delete(`/api/locations/${location.id}`)).ok()).toBe(true)
  }
  await page.goto('/locations')
  await expect(page.getByRole('heading', { name: 'Locations' }).first()).toBeVisible()
  await expect(page.getByTestId('locations-list')).toContainText('No locations yet.')

  await page.getByTestId('locations-add').click()
  await page.getByTestId('locations-name').fill(`Voorbeeld ${stamp}`)
  await page.getByTestId('locations-line1').fill('Dorpsstraat 1')
  await page.getByTestId('locations-postcode').fill('10115')
  await page.getByTestId('locations-city').fill('Utrecht')
  await page.getByTestId('locations-save').click()
  // The country is the Netherlands: a German postcode is refused on its field.
  await expect(page.getByText('This is not a postcode of the chosen country')).toBeVisible()
  await page.getByTestId('locations-postcode').fill('1234ab')
  await expectAccessible(page)
  await page.getByTestId('locations-save').click()
  const first = page.getByRole('row', { name: new RegExp(`Voorbeeld ${stamp}`) })
  await expect(first).toContainText('Main location')
  await expect(first).toContainText('Dorpsstraat 1, 1234 AB Utrecht, Netherlands')

  await page.getByTestId('locations-add').click()
  await page.getByTestId('locations-name').fill(`Filiaal ${stamp}`)
  await page.getByTestId('locations-line1').fill('Markt 2')
  await page.getByTestId('locations-postcode').fill('2801 JA')
  await page.getByTestId('locations-city').fill('Gouda')
  await page.getByRole('checkbox', { name: 'Make this the main location' }).check()
  await page.getByTestId('locations-save').click()
  const second = page.getByRole('row', { name: new RegExp(`Filiaal ${stamp}`) })
  await expect(second).toContainText('Main location')
  await expect(first).not.toContainText('Main location')

  await second.getByRole('button', { name: `Remove: Filiaal ${stamp}` }).click()
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(second).toHaveCount(0)
  await expect(first).toContainText('Main location')
})
