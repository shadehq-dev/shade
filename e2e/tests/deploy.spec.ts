import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '@playwright/test'

/** A stand-in deploy webhook that answers with `status` and counts its calls. */
async function startWebhook(): Promise<{ server: Server, url: string, calls: () => number, answer: (status: number) => void }> {
  let calls = 0
  let status = 200
  const server = createServer((request, response) => {
    calls++
    response.writeHead(status).end()
  })
  await new Promise<void>(resolve => server.listen(0, 'localhost', resolve))
  return {
    server,
    url: `http://localhost:${(server.address() as AddressInfo).port}/rebuild`,
    calls: () => calls,
    answer: (next) => {
      status = next
    }
  }
}

test('shows the deploy status and deploys on request', async ({ page }) => {
  const webhook = await startWebhook()
  try {
    await page.goto('/')
    const log = page.getByRole('button', { name: 'Recent deploys' })

    // Without a webhook, Deploy now is refused.
    await page.getByRole('button', { name: 'Deploy now' }).click()
    await expect(page.getByText('Could not start a deploy').first()).toBeVisible()

    expect((await page.request.patch('/api/settings', { data: { deployWebhookUrl: webhook.url } })).ok()).toBe(true)
    await page.getByRole('button', { name: 'Deploy now' }).click()
    await expect(page.getByText('Deploy requested').first()).toBeVisible()
    // The builder does not report back here, so the call is all the admin knows of.
    await expect(log).toContainText('Sent to the builder')
    expect(webhook.calls()).toBe(1)

    webhook.answer(500)
    await page.getByRole('button', { name: 'Deploy now' }).click()
    await expect(log).toContainText('Deploy failed')
    await log.click()
    const entries = page.getByTestId('deploy-log')
    await expect(entries).toContainText('The webhook answered 500')
    await expect(entries).toContainText('manual deploy')
  } finally {
    await page.request.patch('/api/settings', { data: { deployWebhookUrl: null } })
    webhook.server.close()
  }
})
