import { expect, test } from '../test.ts'

/** A day and time in the site's time zone (Europe/Amsterdam by default), `minutes` from now. */
function inAmsterdam(minutes: number): { date: string, time: string } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(Date.now() + minutes * 60_000)).map(part => [part.type, part.value]))
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` }
}

/*
 * Scheduled publishing (decision 0012): an editor schedules an entry from the button in the entry editor's bar; the
 * core job publishes it at that time (within about a minute), as them. A second schedule is canceled before it runs.
 * The entries are the entry-probe fixture's (decision 0013).
 */
test('schedules an entry to be published, and the job publishes it', async ({ page }) => {
  test.setTimeout(240_000)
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

  // A publish in two or three minutes. The time is cut to the minute: one minute ahead could already have passed
  // when the form is sent (at hh:mm:55, under load), and the server rightly refuses a time in the past.
  const soon = inAmsterdam(2)
  await dialog.getByLabel('What').click()
  await page.getByRole('option', { name: 'Publish', exact: true }).click()
  await dialog.getByLabel('Day').fill(soon.date)
  await dialog.getByLabel('Time').fill(soon.time)
  await dialog.getByRole('button', { name: 'Schedule' }).click()
  await expect(pending.getByText(/^Publish on /)).toBeVisible()

  // The job publishes the entry, then marks the schedule done: waited for on the schedule, the last of the two.
  const schedules = async () => (await (await page.request.get(`/api/schedules?type=entry&collection=entry-probe-pages&id=${id}`)).json() as { action: string, status: string }[])
    .map(schedule => [schedule.action, schedule.status])
  await expect.poll(schedules, { timeout: 200_000, intervals: [5000] }).toEqual([['publish', 'done'], ['unpublish', 'canceled']])
  const current = await (await page.request.get(`/api/collections/entry-probe-pages/${id}`)).json() as { meta: { status: string } }
  expect(current.meta.status).toBe('published')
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
