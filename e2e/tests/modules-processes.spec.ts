import { expect, test, type Page } from '../test.ts'

/*
 * Modules' processes on the Modules page (decision 0013 point 12; module platform design §5 item 5), with core's
 * process-probe fixture installed as a signed server package (e2e/server.ts): `counter` runs on one worker until it is
 * stopped, `crash` throws at once, so it goes to backoff and then to failed after its one restart. The test instance
 * runs the `all` container role, so its processes run in worker threads of the built API (`process-thread.mjs`).
 * Installed switched off, so no other spec sees it: switched on here, and off again at the end.
 */

interface ProcessRow { process: string, status: string, restarts: number, lastError: string | null, lastErrorAt: string | null, seen: boolean }

/** The probe's processes on the current workers, as an admin reads them. */
async function processes(page: Page): Promise<ProcessRow[]> {
  const answer = await page.request.get('/api/packages/processes?plugin=process-probe')
  expect(answer.ok()).toBe(true)
  return (await answer.json() as ProcessRow[]).filter(row => row.seen)
}
const rowOf = async (page: Page, process: string) => (await processes(page)).find(row => row.process === process)

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage()
  await page.request.put('/api/packages/catalog/process-probe/enabled', { data: { enabled: false } })
  await page.close()
})

test('shows an admin a plugin\'s processes with their state, restarts and last error, and restarts a failed one', async ({ page }) => {
  // Threads start, crash, wait their backoff and fail twice here: real time.
  test.setTimeout(120_000)
  // Switched on: the worker starts its processes at the modules message.
  expect((await page.request.put('/api/packages/catalog/process-probe/enabled', { data: { enabled: true } })).ok()).toBe(true)
  await expect.poll(async () => (await rowOf(page, 'crash'))?.status, { timeout: 30_000 }).toBe('failed')
  await expect.poll(async () => (await rowOf(page, 'counter'))?.status, { timeout: 30_000 }).toBe('running')

  await page.goto('/modules')
  const table = page.getByTestId('plugin-processes-process-probe')
  await expect(table.getByTestId('plugin-process-status-process-probe-counter')).toHaveText('Running')
  await expect(table.getByTestId('plugin-process-status-process-probe-crash')).toHaveText('Failed')
  await expect(table.getByTestId('plugin-process-error-process-probe-crash')).toContainText('The probe crashed on purpose')
  // Its health (decision 0013 point 19), measured by SHADE: the failed process needs attention, said in plain words.
  const health = page.getByTestId('package-health-process-probe')
  await expect(health).toContainText('Needs attention')
  await expect(health).toContainText('Something in this module is not working as it should.')
  await expect(health).toContainText('Background work of this module (crash) has stopped. Use Restart in the list above to start it again.')
  // Its restarts: one restart, then the second crash marked it failed.
  await expect(table.getByRole('row').filter({ hasText: 'crash' })).toContainText('Every worker')
  const crash = await rowOf(page, 'crash')
  expect(crash).toMatchObject({ restarts: 2, lastError: 'The probe crashed on purpose' })

  // An admin's Restart: it starts again on every worker that has it, and (being the probe) fails again.
  await table.getByTestId('plugin-process-restart-process-probe-crash').click()
  await expect(page.getByText('Restarting crash: the workers follow within seconds.').first()).toBeVisible()
  await expect.poll(async () => (await rowOf(page, 'crash'))?.lastErrorAt, { timeout: 30_000 }).not.toBe(crash?.lastErrorAt)
  await expect.poll(async () => (await rowOf(page, 'crash'))?.status, { timeout: 30_000 }).toBe('failed')
  // Audited, and each crash is in the error log as the module's, with the process as its scope.
  const audit = await (await page.request.get('/api/audit?action=packages.process-restart')).json() as { items: { action: string, targetId: string }[] }
  expect(audit.items[0]).toMatchObject({ action: 'packages.process-restart', targetId: 'process-probe' })
  const errors = await (await page.request.get('/api/errors?source=package:process-probe&status=all')).json() as { items: { scope: string, message: string }[] }
  expect(errors.items).toEqual(expect.arrayContaining([expect.objectContaining({ scope: 'process:crash', message: expect.stringContaining('The probe crashed on purpose') })]))

  // Switched off: every process of it stops.
  expect((await page.request.put('/api/packages/catalog/process-probe/enabled', { data: { enabled: false } })).ok()).toBe(true)
  await expect.poll(async () => (await processes(page)).map(row => row.status), { timeout: 30_000 }).toEqual(['stopped', 'stopped'])
})
