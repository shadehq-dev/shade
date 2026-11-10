import { expect, test } from '../test.ts'

test('reads, downloads and deletes form submissions', async ({ page }) => {
  // A form, built and published through the collection API, and a visitor's submission through the public route.
  const title = `Inschrijving ${Date.now()}`
  const created = await (await page.request.post('/api/collections/forms', { data: { data: {
    title,
    fields: [{ label: 'Naam', type: 'text', required: true }, { label: 'E-mail', type: 'email', required: true }],
    submitLabel: 'Verstuur',
    successMessage: 'Dank je!'
  } } })).json() as { id: string }
  expect((await page.request.post(`/api/collections/forms/${created.id}/publish`, { data: {} })).ok()).toBe(true)
  const sent = await page.request.post(`/api/v1/user/forms/${created.id}/submit`, { data: { values: { f0: 'Ann', f1: 'ann@example.test' }, elapsedMs: 9000 } })
  expect(sent.ok()).toBe(true)

  // The screen loads the admin, the forms and then their submissions: under load that can take longer than an
  // expectation waits, so the test waits for the submissions to arrive, then for the row.
  const listed = page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === `/api/forms/${created.id}/submissions`)
  await page.goto(`/form-submissions?form=${created.id}`)
  expect((await listed).ok()).toBe(true)
  const row = page.getByRole('row', { name: /ann@example\.test/ })
  await expect(row).toContainText('Ann')
  await expect(page.getByRole('link', { name: 'Download CSV' })).toHaveAttribute('href', `/api/forms/${created.id}/submissions.csv`)
  const csv = await (await page.request.get(`/api/forms/${created.id}/submissions.csv`)).text()
  expect(csv).toContain('Sent,Naam,E-mail')

  // The inbox (decision 0010): new until read, counted in the sidebar, answered by email.
  await expect(row.getByText('New', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: /Form submissions/ })).toContainText(/\d/)
  await expect(row.getByRole('link', { name: 'Reply by email' })).toHaveAttribute('href', /^mailto:ann%40example\.test\?subject=Re%3A%20/)
  await row.getByRole('button', { name: 'Mark as read' }).click()
  await expect(row.getByText('New', { exact: true })).toHaveCount(0)
  await row.getByRole('button', { name: 'Mark as unread' }).click()
  await expect(row.getByText('New', { exact: true })).toBeVisible()

  await row.getByRole('button', { name: 'Delete this submission' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('Submission deleted').first()).toBeVisible()
  await expect(row).toHaveCount(0)
})

test('shows a field only when it applies, and lets a draft have fewer items than publishing needs', async ({ page }) => {
  const created = await (await page.request.post('/api/collections/forms', { data: { data: {
    title: `Vragen ${Date.now()}`, fields: [{ label: 'Vraag', type: 'text' }]
  } } })).json() as { id: string }
  await page.goto(`/collections/forms/${created.id}`)
  await page.getByRole('button', { name: 'Vraag', exact: true }).click()
  // Choices only matter for a choice (showIf in an entry form's repeater item).
  await expect(page.getByLabel('Choices')).toHaveCount(0)
  await page.getByRole('combobox', { name: 'Type' }).click()
  await page.getByRole('option', { name: 'Choice from a list', exact: true }).click()
  await expect(page.getByLabel('Choices')).toBeVisible()
  // Radio buttons take the same choices.
  await page.getByRole('combobox', { name: 'Type' }).click()
  await page.getByRole('option', { name: 'Choice of buttons', exact: true }).click()
  await expect(page.getByLabel('Choices')).toBeVisible()
  await page.getByRole('combobox', { name: 'Type' }).click()
  await page.getByRole('option', { name: 'Checkbox', exact: true }).click()
  await expect(page.getByLabel('Choices')).toHaveCount(0)

  // The repeater needs one field to publish, but a draft may have none for a moment.
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(page.getByText('At least 1 needed before publishing.')).toBeVisible()
})

test('connects a plugin to a form, shows what it was sent, sends a failed one again, and disconnects it', async ({ page }) => {
  // Core's lead-probe fixture can receive submissions (decision 0010); it fails a submission named "fail-once" once
  // and one named "fail-five" five times, every try the queue makes (its retry wait is short here, e2e/server.ts).
  const title = `Offerte ${Date.now()}`
  const created = await (await page.request.post('/api/collections/forms', { data: { data: {
    title,
    fields: [{ label: 'Naam', type: 'text', required: true }, { label: 'E-mail', type: 'email', required: true }],
    submitLabel: 'Verstuur',
    successMessage: 'Dank je!'
  } } })).json() as { id: string }
  expect((await page.request.post(`/api/collections/forms/${created.id}/publish`, { data: {} })).ok()).toBe(true)
  // From an address of its own, a new one on a retry: the route allows five submissions per address in ten minutes, and
  // this test's four (and a retry's) must not share them with the other tests on this server.
  const address = `203.0.113.${60 + test.info().retry}`
  const submit = (name: string) => page.request.post(`/api/v1/user/forms/${created.id}/submit`, { data: { values: { f0: name, f1: `${name}@example.test` }, elapsedMs: 9000 }, headers: { 'x-forwarded-for': address } })

  await page.goto(`/form-submissions?form=${created.id}`)
  const plugins = page.getByTestId('form-plugins')
  await expect(plugins).toContainText('No plugin receives the submissions of this form.')
  await plugins.getByRole('combobox', { name: 'Choose a plugin' }).click()
  await page.getByRole('option', { name: 'lead-probe', exact: true }).click()
  await plugins.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByText('lead-probe now receives the submissions of this form').first()).toBeVisible()
  await expect(plugins.getByTestId('form-plugin-lead-probe')).toBeVisible()

  // The visitor's submission is kept whatever the plugin does. The plugin gets it on the worker after the visitor's
  // answer, so the screen shows it once the delivery is recorded. One that fails once is tried again and gets through
  // by itself; one that fails every try shows as not delivered, and is sent again.
  expect((await submit('fail-once')).ok()).toBe(true)
  expect((await submit('fail-five')).ok()).toBe(true)
  expect((await submit('bob')).ok()).toBe(true)
  const failed = page.getByRole('row', { name: /fail-five@example\.test/ })
  await expect(async () => {
    await page.reload()
    await expect(page.getByRole('row', { name: /fail-once@example\.test/ }).getByTestId('delivery-lead-probe')).toContainText('lead-probe: delivered', { timeout: 1000 })
    await expect(failed.getByTestId('delivery-lead-probe')).toContainText('lead-probe: not delivered', { timeout: 1000 })
    await expect(page.getByRole('row', { name: /bob@example\.test/ }).getByTestId('delivery-lead-probe')).toContainText('lead-probe: delivered', { timeout: 1000 })
  }).toPass({ timeout: 30_000 })
  await failed.getByRole('button', { name: 'Send to lead-probe again' }).click()
  await expect(page.getByText('Sent to lead-probe').first()).toBeVisible()
  await expect(failed.getByTestId('delivery-lead-probe')).toContainText('lead-probe: delivered')
  await expect(failed.getByRole('button', { name: 'Send to lead-probe again' })).toHaveCount(0)
  // The failure is in the error log, the connection and the resend in the audit log.
  const errors = await (await page.request.get('/api/errors?search=lead%20service')).json() as { items: { plugin: string, scope: string }[] }
  expect(errors.items).toEqual(expect.arrayContaining([expect.objectContaining({ plugin: 'lead-probe', scope: 'forms.onSubmission' })]))
  const audit = await (await page.request.get(`/api/audit?targetId=${created.id}`)).json() as { items: { action: string }[] }
  expect(audit.items.map(entry => entry.action)).toContain('forms.connect')

  // Disconnected: it receives no more.
  await plugins.getByRole('button', { name: 'Disconnect lead-probe' }).click()
  await expect(page.getByText('lead-probe no longer receives the submissions of this form').first()).toBeVisible()
  await expect(plugins).toContainText('No plugin receives the submissions of this form.')
  expect((await submit('cas')).ok()).toBe(true)
  await page.reload()
  await expect(page.getByRole('row', { name: /cas@example\.test/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /cas@example\.test/ }).getByTestId('delivery-lead-probe')).toHaveCount(0)
})

test('shows an editor which plugins receive a form, and leaves connecting them and sending again to admins', async ({ page, browser }) => {
  const stamp = Date.now()
  const created = await (await page.request.post('/api/collections/forms', { data: { data: {
    title: `Aanvraag ${stamp}`,
    fields: [{ label: 'Naam', type: 'text', required: true }, { label: 'E-mail', type: 'email', required: true }],
    submitLabel: 'Verstuur',
    successMessage: 'Dank je!'
  } } })).json() as { id: string }
  expect((await page.request.post(`/api/collections/forms/${created.id}/publish`, { data: {} })).ok()).toBe(true)
  expect((await page.request.post(`/api/forms/${created.id}/plugins`, { data: { plugin: 'lead-probe' } })).ok()).toBe(true)
  // A submission the plugin fails on: an admin could send it again, an editor cannot. From an address of its own, so
  // the suite's submissions stay under the route's rate limit (five per address in ten minutes).
  expect((await page.request.post(`/api/v1/user/forms/${created.id}/submit`, {
    data: { values: { f0: 'fail-five', f1: `dina-${stamp}@example.test` }, elapsedMs: 9000 },
    headers: { 'x-forwarded-for': '203.0.113.59' }
  })).ok()).toBe(true)
  await page.goto(`/form-submissions?form=${created.id}`)
  const row = page.getByRole('row', { name: new RegExp(`dina-${stamp}@example\\.test`) })
  await expect(async () => {
    await page.reload()
    await expect(row.getByTestId('delivery-lead-probe')).toContainText('lead-probe: not delivered', { timeout: 1000 })
  }).toPass({ timeout: 30_000 })
  await expect(row.getByRole('button', { name: 'Send to lead-probe again' })).toBeVisible()

  // An editor, who may change forms, from an address of their own (the sign-in rate limit).
  const email = `forms-editor-${stamp}@shade.test`
  const password = `pw-${crypto.randomUUID()}`
  expect((await page.request.post('/api/team', { data: { email, name: 'Dina Editor', role: 'editor', password } })).ok()).toBe(true)
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.58' } })
  const editor = await context.newPage()
  await editor.goto('/login')
  await editor.getByLabel('Email').fill(email)
  await editor.getByLabel('Password').fill(password)
  await editor.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(editor).not.toHaveURL(/\/login/)
  await editor.goto(`/form-submissions?form=${created.id}`)
  const plugins = editor.getByTestId('form-plugins')
  await expect(plugins.getByTestId('form-plugin-lead-probe')).toBeVisible()
  await expect(plugins).toContainText('Only admins connect plugins to a form')
  await expect(plugins.getByRole('button', { name: 'Disconnect lead-probe' })).toHaveCount(0)
  await expect(plugins.getByRole('combobox', { name: 'Choose a plugin' })).toHaveCount(0)
  const editorRow = editor.getByRole('row', { name: new RegExp(`dina-${stamp}@example\\.test`) })
  await expect(editorRow.getByTestId('delivery-lead-probe')).toContainText('lead-probe: not delivered')
  await expect(editorRow.getByRole('button', { name: 'Send to lead-probe again' })).toHaveCount(0)
  // Nor through the API.
  const [submission] = (await (await editor.request.get(`/api/forms/${created.id}/submissions`)).json() as { items: { id: string }[] }).items
  expect((await editor.request.delete(`/api/forms/${created.id}/plugins/lead-probe`)).status()).toBe(403)
  expect((await editor.request.post(`/api/forms/${created.id}/plugins`, { data: { plugin: 'lead-probe' } })).status()).toBe(403)
  expect((await editor.request.post(`/api/forms/${created.id}/submissions/${submission!.id}/resend`, { data: { plugin: 'lead-probe' } })).status()).toBe(403)
  await context.close()
})
