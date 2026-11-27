import { expectAccessible } from '../a11y.ts'
import { setUpEmail } from '../helpers.ts'
import { expect, test } from '../test.ts'

/*
 * The wording of core's emails (decision 0013 point 23): an admin opens Settings › Email › Messages, edits an email's
 * subject and text with its placeholders, sees the preview, cannot save without the link, saves, sends a test to
 * themselves and resets it to the default.
 */
test('edits an email\'s wording, previews it, sends a test and resets it to the default', async ({ page }) => {
  await setUpEmail(page.request)
  await page.goto('/email')
  await page.getByTestId('email-tabs').getByRole('link', { name: 'Messages' }).click()
  await expect(page).toHaveURL(/\/email\/messages$/)
  // A tab beside its siblings goes back to none of them; an email goes back to the messages.
  const crumbs = page.getByRole('navigation', { name: 'Where you are' })
  await expect(crumbs.getByRole('link')).toHaveCount(0)
  for (const group of ['Team', 'Accounts', 'Alerts']) await expect(page.getByRole('heading', { name: group, exact: true })).toBeVisible()
  await expectAccessible(page)

  await page.getByTestId('email-messages-team').getByRole('link', { name: /Invitation/ }).click()
  await expect(page).toHaveURL(/\/email\/messages\/team\.invite$/)
  await expect(crumbs.getByRole('link', { name: 'Messages' })).toHaveAttribute('href', '/email/messages')
  await expect(page.getByTestId('email-message-state')).toHaveText('Default text')
  const subject = page.getByLabel('Subject', { exact: true })
  const body = page.getByLabel('Text', { exact: true })
  await expect(subject).toHaveValue('You are invited to the admin of {siteName}')
  await expectAccessible(page)

  // Without the link the email cannot be saved, and the screen says why.
  await subject.fill('Welcome to {siteName}')
  await body.fill('Hello {name},\n\nChoose your password here:\n')
  await expect(page.getByText('Keep the placeholder link in the body').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled()

  // A placeholder goes in where the cursor was.
  await body.click()
  await body.press('End')
  await page.getByRole('button', { name: 'Insert the placeholder link' }).click()
  await expect(body).toHaveValue('Hello {name},\n\nChoose your password here:\n{link}')
  const preview = page.getByTestId('email-message-preview')
  await expect(preview.getByTestId('email-message-preview-body')).toHaveText('Hello Ann de Vries,\n\nChoose your password here:\nhttps://admin.example.org/reset-password?token=voorbeeld')
  await expect(preview.getByTestId('email-message-preview-subject')).toHaveText('Welcome to Voorbeeld')

  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Message saved').first()).toBeVisible()
  await expect(page.getByTestId('email-message-state')).toHaveText('Edited')
  // The list says which language was edited.
  await page.getByRole('link', { name: 'All messages' }).click()
  await expect(page.getByTestId('email-messages-team').getByRole('link', { name: /Invitation/ })).toContainText('Edited: English')
  await page.getByTestId('email-messages-team').getByRole('link', { name: /Invitation/ }).click()
  await expect(subject).toHaveValue('Welcome to {siteName}')

  // The test goes to the admin's own address; this instance's mail server does not exist, so it fails and is logged.
  await page.getByRole('button', { name: 'Send test to me' }).click()
  await expect(page.getByText('The test could not be sent').first()).toBeVisible({ timeout: 30_000 })
  const log = await (await page.request.get('/api/email/log', { params: { perPage: 5 } })).json() as { items: { subject: string, source: string }[] }
  expect(log.items[0]).toMatchObject({ subject: 'Welcome to Voorbeeld', source: 'test' })

  await page.getByRole('button', { name: 'Reset to default' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Reset to default' }).click()
  await expect(page.getByText('Back to the default text').first()).toBeVisible()
  await expect(page.getByTestId('email-message-state')).toHaveText('Default text')
  await expect(subject).toHaveValue('You are invited to the admin of {siteName}')

  // Each change is audited.
  const audit = await (await page.request.get('/api/audit', { params: { action: 'email.templates.update', perPage: 10 } })).json() as { items: { summary: string }[] }
  expect(audit.items.map(item => item.summary)).toEqual(expect.arrayContaining(['Edited the wording of the team.invite email (en)', 'Reset the wording of the team.invite email (en) to the default']))
})
