import { expect, test } from '../test.ts'
import { expectAccessible } from '../a11y.ts'

/*
 * Background data tasks (decision 0002 point 6.1) on Settings: the backfill-probe fixture's tasks, queued when the worker
 * started, wait while the plugin is off (as it is installed) and run once this test switches it on. `count` is done with
 * its rows counted, `slow` runs while an admin pauses and resumes it, and `flaky` fails every try of its first round,
 * shows its error, and goes through once an admin retries it, which also takes it off the features that need attention.
 * The plugin is switched off again at the end, so the instance's other tests never see its tasks run.
 */
test('shows each background task\'s progress, pauses and resumes one, and retries a failed one', async ({ page }) => {
  await page.goto('/settings#data-tasks')
  const card = page.getByTestId('data-tasks')
  await expect(card).toContainText('Background tasks')
  // Off: they wait, without a try counted.
  await expect(card.getByTestId('data-task-state-backfill-probe:count')).toHaveText('Waiting')
  await expect(card.getByTestId('data-task-error-backfill-probe:count')).toHaveCount(0)

  expect((await page.request.put('/api/plugins/catalog/backfill-probe/enabled', { data: { enabled: true } })).ok()).toBe(true)
  try {
    await page.reload()
    const count = card.getByTestId('data-task-backfill-probe:count')
    await expect(count.getByTestId('data-task-state-backfill-probe:count')).toHaveText('Done', { timeout: 60_000 })
    await expect(count.getByRole('status')).toContainText('30 of 30 rows done (100 %).')
    await expect(count.getByRole('progressbar', { name: 'Progress of backfill-probe:count' })).toBeVisible()

    // Failed after its tries (a fraction of a second each in the tests), with the error it gave.
    const flaky = card.getByTestId('data-task-backfill-probe:flaky')
    await expect(flaky.getByTestId('data-task-state-backfill-probe:flaky')).toHaveText('Failed', { timeout: 60_000 })
    await expect(flaky.getByTestId('data-task-error-backfill-probe:flaky')).toContainText('Stopped after 5 tries')
    await expect(flaky.getByTestId('data-task-error-backfill-probe:flaky')).toContainText('The price list is not there yet')
    await expectAccessible(page)
    const retried = page.waitForResponse(response => response.url().includes('/api/data-tasks/') && response.url().endsWith('/retry'))
    await flaky.getByRole('button', { name: 'Retry backfill-probe:flaky' }).click()
    expect(await (await retried).json()).toMatchObject({ id: 'backfill-probe:flaky', state: 'pending', attempts: 0, lastError: null })
    await expect(flaky.getByTestId('data-task-state-backfill-probe:flaky')).toHaveText('Done', { timeout: 30_000 })
    await expect(flaky.getByTestId('data-task-error-backfill-probe:flaky')).toHaveCount(0)

    // Running, a minute between its batches: paused, then resumed from where it stopped.
    const slow = card.getByTestId('data-task-backfill-probe:slow')
    await expect(slow.getByTestId('data-task-state-backfill-probe:slow')).toHaveText('Running', { timeout: 30_000 })
    await expect(slow.getByRole('status')).toContainText(/\d of 5 rows done/)
    await slow.getByRole('button', { name: 'Pause backfill-probe:slow' }).click()
    await expect(slow.getByTestId('data-task-state-backfill-probe:slow')).toHaveText('Paused')
    await page.reload()
    await expect(slow.getByTestId('data-task-state-backfill-probe:slow')).toHaveText('Paused')
    await slow.getByRole('button', { name: 'Resume backfill-probe:slow' }).click()
    await expect(slow.getByTestId('data-task-state-backfill-probe:slow')).toHaveText('Running')
    await expect(slow.getByRole('button', { name: 'Pause backfill-probe:slow' })).toBeVisible()

    const audit = await (await page.request.get('/api/audit?action=data-tasks.retry')).json() as { items: { action: string, summary: string }[] }
    expect(audit.items[0]).toMatchObject({ action: 'data-tasks.retry', summary: 'Retried the background task backfill-probe:flaky' })
    // Pausing a task that is not running is refused.
    expect((await page.request.post(`/api/data-tasks/${encodeURIComponent('backfill-probe:count')}/pause`)).status()).toBe(409)

    // The failed task, retried, no longer counts against the feature's health.
    const health = await (await page.request.get('/api/features/health')).json() as { feature: string, healthy: boolean, problems: unknown[] }[]
    expect(health.find(feature => feature.feature === 'data-tasks')).toMatchObject({ healthy: true, problems: [] })
    await page.goto('/plugins')
    await expect(page.getByTestId('feature-health-data-tasks')).toHaveCount(0)
  } finally {
    expect((await page.request.put('/api/plugins/catalog/backfill-probe/enabled', { data: { enabled: false } })).ok()).toBe(true)
  }
})
