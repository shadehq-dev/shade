import { expect, test } from '../test.ts'

/** A day and time in the site's time zone (Europe/Amsterdam by default), `minutes` from now. */
function inAmsterdam(minutes: number): { date: string, time: string } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(Date.now() + minutes * 60_000)).map(part => [part.type, part.value]))
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` }
}

/*
 * Scheduled publishing (decision 0012): an editor schedules an entry from the button in the entry editor's bar and sees
 * what is pending; a schedule is canceled before it runs. The entries are the entry-probe fixture's (decision 0013).
 * The core job that runs a due schedule, as the editor who scheduled it, is proven on Postgres
 * (`shade/test/features/publishing/server/scheduled-publications.test.ts`): waiting here for the real job's next tick took two to
 * three minutes of every full run.
 */
test('schedules an unpublish and a publish, and shows what is pending', async ({ page }) => {
  const created = await page.request.post('/api/collections/entry-probe-pages', { data: { data: { title: 'Winter sale', slug: `winter-sale-${Date.now()}` } } })
  const { id } = await created.json() as { id: string }

  await page.goto(`/collections/entry-probe-pages/${id}`)
  await page.getByTestId('publish-schedule').click()
  const dialog = page.getByRole('dialog', { name: 'Schedule publishing' })
  await expect(dialog.getByText('Nothing is scheduled.')).toBeVisible()

  // An unpublish far ahead, canceled again.
  const later = inAmsterdam(60 * 24 * 7)
  await dialog.getByLabel('What').click()
  await page.getByRole('option', { name: 'Unpublish' }).click()
  await dialog.getByLabel('Day').fill(later.date)
  await dialog.getByLabel('Time').fill(later.time)
  await dialog.getByRole('button', { name: 'Schedule' }).click()
  const pending = dialog.getByTestId('publish-schedule-pending')
  await expect(pending.getByText(/^Unpublish on /)).toBeVisible()
  await pending.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog.getByText('Nothing is scheduled.')).toBeVisible()

  // A publish tomorrow, still pending when the dialog is opened again.
  const tomorrow = inAmsterdam(60 * 24)
  await dialog.getByLabel('What').click()
  await page.getByRole('option', { name: 'Publish', exact: true }).click()
  await dialog.getByLabel('Day').fill(tomorrow.date)
  await dialog.getByLabel('Time').fill(tomorrow.time)
  await dialog.getByRole('button', { name: 'Schedule' }).click()
  await expect(pending.getByText(/^Publish on /)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await page.reload()
  await page.getByTestId('publish-schedule').click()
  await expect(pending.getByText(/^Publish on /)).toBeVisible()
  await expect(pending.getByText(/^Unpublish on /)).toHaveCount(0)
})

test('schedules an entry from the entry editor, and cancels it', async ({ page }) => {
  const created = await page.request.post('/api/collections/entry-probe-posts', { data: { data: { title: 'Holiday hours', slug: `holiday-hours-${Date.now()}`, date: '2026-12-20' } } })
  const { id } = await created.json() as { id: string }
  await page.goto(`/collections/entry-probe-posts/${id}`)
  await page.getByTestId('publish-schedule').click()
  const dialog = page.getByRole('dialog', { name: 'Schedule publishing' })
  const later = inAmsterdam(60 * 24 * 3)
  await dialog.getByLabel('Day').fill(later.date)
  await dialog.getByLabel('Time').fill(later.time)
  await dialog.getByRole('button', { name: 'Schedule' }).click()
  await expect(dialog.getByTestId('publish-schedule-pending').getByText(/^Publish on /)).toBeVisible()
  await dialog.getByTestId('publish-schedule-pending').getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog.getByText('Nothing is scheduled.')).toBeVisible()
})
