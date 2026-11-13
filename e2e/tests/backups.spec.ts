import { expectAccessible } from '../a11y.ts'
import { expect, test } from '../test.ts'

/*
 * The Backups card on Settings (decision 0003 point 9). The test instance has no backup target (no SHADE_BACKUP_URL), so the card
 * says built-in backups are off; what an admin sets is saved all the same, and the worker reads it where there is a target.
 */

const DEFAULTS = { cron: '0 3 * * *', keep: { daily: 7, weekly: 4, monthly: 6 } }

test('an admin sees that built-in backups are off and sets when they run and how many are kept', async ({ page }) => {
  await page.goto('/settings')
  const card = page.getByTestId('backups-card')
  await expect(card.getByText('Backups', { exact: true }).first()).toBeVisible()
  await expect(card.getByTestId('backups-off')).toBeVisible()
  await expect(card.getByTestId('backups-cron')).toHaveValue(DEFAULTS.cron)
  await expect(card.getByTestId('backups-save')).toBeDisabled()
  await expectAccessible(page)

  await card.getByTestId('backups-cron').fill('30 2 * * *')
  await card.getByRole('spinbutton', { name: 'Daily backups kept' }).fill('14')
  await card.getByTestId('backups-save').click()
  await expect(page.getByText('Backup settings saved').first()).toBeVisible()

  await page.reload()
  await expect(page.getByTestId('backups-cron')).toHaveValue('30 2 * * *')
  await expect(page.getByRole('spinbutton', { name: 'Daily backups kept' })).toHaveValue('14')
  const saved = await (await page.request.get('/api/backups')).json() as { settings: typeof DEFAULTS, status: { enabled: boolean } }
  expect(saved.settings).toEqual({ cron: '30 2 * * *', keep: { daily: 14, weekly: 4, monthly: 6 } })
  expect(saved.status.enabled).toBe(false)

  // Back to the environment's values for the other tests. The button fills the form at once, so the form can't say the
  // save is done: its answer does.
  await page.getByRole('button', { name: 'Use the environment\'s values' }).click()
  await expect(page.getByTestId('backups-cron')).toHaveValue(DEFAULTS.cron)
  const reset = page.waitForResponse(answer => answer.url().endsWith('/api/backups') && answer.request().method() === 'PATCH')
  await page.getByTestId('backups-save').click()
  expect((await reset).ok()).toBe(true)
  expect((await (await page.request.get('/api/backups')).json() as { settings: typeof DEFAULTS }).settings).toEqual(DEFAULTS)
})

test('a cron expression that is none is refused, by the server too', async ({ page }) => {
  await page.goto('/settings')
  const card = page.getByTestId('backups-card')
  await card.getByTestId('backups-cron').fill('every night')
  await card.getByTestId('backups-save').click()
  await expect(card.getByText('Not a cron expression: five fields, such as 0 3 * * *')).toBeVisible()

  const refused = await page.request.patch('/api/backups', { data: { cron: 'every night', keep: DEFAULTS.keep } })
  expect(refused.status()).toBe(422)
  const tooMany = await page.request.patch('/api/backups', { data: { cron: DEFAULTS.cron, keep: { daily: 0, weekly: 4, monthly: 6 } } })
  expect(tooMany.status()).toBe(422)
  expect((await (await page.request.get('/api/backups')).json() as { settings: typeof DEFAULTS }).settings).toEqual(DEFAULTS)
})

test('the backups alert rule is listed with the other security alerts', async ({ page }) => {
  await page.goto('/settings')
  await expect(page.getByText('Backups are not running', { exact: true })).toBeVisible()
})

test('Back up now is for admins, and refused where there is no backup target', async ({ page }) => {
  await page.goto('/settings')
  const card = page.getByTestId('backups-card')
  // The test instance has no target: the card says so and offers no button; the server refuses all the same.
  await expect(card.getByTestId('backups-off')).toBeVisible()
  await expect(card.getByTestId('backups-now')).toHaveCount(0)
  const refused = await page.request.post('/api/backups/run')
  expect(refused.status()).toBe(422)
  expect((await (await page.request.get('/api/backups')).json() as { busy: boolean }).busy).toBe(false)
})
