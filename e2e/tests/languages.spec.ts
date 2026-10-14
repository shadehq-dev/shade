import { expect, test, type APIRequestContext } from '@playwright/test'

/** English as a hidden language next to Dutch, as the first test adds it: each test can run on its own. */
async function withHiddenEnglish(request: APIRequestContext) {
  const languages = await (await request.get('/api/languages')).json() as { default: string, others: { code: string, visible: boolean }[] }
  if (languages.others.some(other => other.code === 'en')) return
  const others = [...languages.others, { code: 'en', visible: false }]
  expect((await request.patch('/api/settings', { data: { languages: { default: languages.default, others } } })).ok()).toBe(true)
}

test('adds a language that is being prepared', async ({ page }) => {
  await page.goto('/settings')
  await expect(page.getByText('Only the default language.')).toBeVisible()
  await page.getByRole('button', { name: 'Add language' }).click()
  await page.getByLabel('Language code').fill('en')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved', { exact: false }).first()).toBeVisible()

  await page.reload()
  await expect(page.getByLabel('Language code')).toHaveValue('en')
  await expect(page.getByText('Being prepared', { exact: true })).toBeVisible()
  const languages = await (await page.request.get('/api/languages')).json()
  expect(languages).toEqual({ default: 'nl', others: [{ code: 'en', visible: false }] })
})

test('translates the footer into another language', async ({ page }) => {
  await withHiddenEnglish(page.request)
  // Dutch text to translate: empty text is not missing, so a fresh footer shows no warning.
  const dutch = `© {year} Voorbeeld ${Date.now()}`
  const footer = await (await page.request.get('/api/collections/footer/singleton')).json() as { id: string, data: Record<string, unknown>, meta: { latestVersionId: string | null } }
  const saved = await page.request.put(`/api/collections/footer/${footer.id}`, { data: { data: { ...footer.data, copyright: dutch }, baseVersionId: footer.meta.latestVersionId } })
  expect(saved.ok()).toBe(true)

  await page.goto('/collections/footer')
  const copyright = page.getByRole('textbox', { name: 'Copyright' })
  await expect(copyright).toHaveValue(dutch)

  await page.getByRole('combobox', { name: 'Language' }).click()
  await page.getByRole('option', { name: 'English (hidden)' }).click()
  await expect(page).toHaveURL(/language=en/)
  // Nothing is translated yet: the Dutch text shows, with a warning.
  await expect(page.getByText('not translated into English yet')).toBeVisible()
  await expect(copyright).toHaveValue(dutch)

  await copyright.fill('© {year} Sky, in English')
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled()

  await page.reload()
  await expect(copyright).toHaveValue('© {year} Sky, in English')

  // The Dutch text is untouched.
  await page.getByRole('combobox', { name: 'Language' }).click()
  await page.getByRole('option', { name: 'Dutch' }).click()
  await expect(page).not.toHaveURL(/language=/)
  await expect(copyright).toHaveValue(dutch)
})

test('translates a page in the visual editor', async ({ page }) => {
  await withHiddenEnglish(page.request)
  const created = await page.request.post('/api/pages', { data: { title: 'Taaltest', slug: `taaltest-${Date.now()}` } })
  const { id } = await created.json() as { id: string }
  await page.goto(`/pages/${id}`)
  const outline = page.getByTestId('outline')
  await outline.getByRole('button', { name: 'Add block' }).click()
  const picker = page.getByRole('dialog', { name: 'Add block' })
  await picker.getByPlaceholder(/Search/).fill('hero')
  await picker.getByPlaceholder(/Search/).press('Enter')
  const headline = page.getByRole('textbox', { name: /^Headline/ })
  await headline.fill('Welkom aan boord')
  await expect(page.getByTestId('autosave-status')).toHaveText(/Saved/, { timeout: 10_000 })

  // English: the structure is fixed and the Dutch text shows until translated.
  await page.getByRole('combobox', { name: 'Language' }).click()
  await page.getByRole('option', { name: 'English (hidden)' }).click()
  await expect(outline.getByRole('button', { name: 'Add block' })).toHaveCount(0)
  await expect(page.getByText(/not translated into English yet/)).toBeVisible()
  await outline.getByRole('button', { name: /^Hero/ }).click()
  await expect(headline).toHaveValue('Welkom aan boord')
  // Fields that are the same in every language are locked.
  await expect(page.getByRole('combobox', { name: 'Style' })).toHaveCount(0)

  await headline.fill('Welcome aboard')
  await expect(page.getByTestId('autosave-status')).toHaveText(/Saved/, { timeout: 10_000 })
  const english = await (await page.request.get(`/api/collections/pages/${id}?locale=en`)).json() as { data: { content: { props: { headline: string } }[] } }
  expect(english.data.content[0]!.props.headline).toBe('Welcome aboard')
  const dutch = await (await page.request.get(`/api/pages/${id}`)).json() as { draft: { content: { props: { headline: string } }[] } }
  expect(dutch.draft.content[0]!.props.headline).toBe('Welkom aan boord')

  // The text view (decision 0015): every text next to the default language's.
  await page.getByRole('button', { name: 'Text view' }).click()
  const view = page.getByRole('dialog')
  await expect(view.getByText('Welkom aan boord')).toBeVisible()
  await expect(view.getByText('Taaltest').first()).toBeVisible()
  await view.getByRole('textbox', { name: 'Title', exact: true }).fill('Language test')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('autosave-status')).toHaveText(/Saved/, { timeout: 10_000 })
  const titled = await (await page.request.get(`/api/collections/pages/${id}?locale=en`)).json() as { data: { title: string } }
  expect(titled.data.title).toBe('Language test')
})

test('translates the questions of an FAQ block, and keeps them with their question', async ({ page }) => {
  await withHiddenEnglish(page.request)
  const answer = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
  const faq = { id: 'faq1', type: 'faq', variant: 'accordion', props: { headline: 'Vragen', intro: '', structuredData: false, items: [{ question: 'Wat kost het?', answer: answer('Niets.') }, { question: 'Waar zijn jullie?', answer: answer('In Delft.') }] } }
  const created = await page.request.post('/api/pages', { data: { title: 'FAQ-taaltest', slug: `faq-taaltest-${Date.now()}`, content: [faq] } })
  const { id } = await created.json() as { id: string }
  await page.goto(`/pages/${id}`)
  await page.getByRole('combobox', { name: 'Language' }).click()
  await page.getByRole('option', { name: 'English (hidden)' }).click()
  await page.getByTestId('outline').getByRole('button', { name: /^FAQ/ }).click()

  const question = page.getByRole('textbox', { name: /^Question/ }).first()
  if (!(await question.isVisible())) await page.getByRole('button', { name: /Wat kost het\?/ }).first().click()
  await expect(question).toHaveValue('Wat kost het?')
  await question.fill('What does it cost?')
  await expect(page.getByTestId('autosave-status')).toHaveText(/Saved/, { timeout: 10_000 })

  type Faq = { content: { props: { items: { id: string, question: string }[] } }[] }
  const english = await (await page.request.get(`/api/collections/pages/${id}?locale=en`)).json() as { data: Faq }
  expect(english.data.content[0]!.props.items.map(item => item.question)).toEqual(['What does it cost?', 'Waar zijn jullie?'])
  const dutch = await (await page.request.get(`/api/pages/${id}`)).json() as { draft: Faq }
  expect(dutch.draft.content[0]!.props.items.map(item => item.question)).toEqual(['Wat kost het?', 'Waar zijn jullie?'])
})

test('translates the choices of a form line by line (decision 7)', async ({ page }) => {
  await withHiddenEnglish(page.request)
  const created = await (await page.request.post('/api/collections/forms', { data: { data: {
    title: `Keuzes ${Date.now()}`, fields: [{ label: 'Dag', type: 'select', options: ['Zaterdag', 'Zondag'].join('\n') }], submitLabel: 'Verstuur', successMessage: 'Dank je!'
  } } })).json() as { id: string }
  await page.goto(`/collections/forms/${created.id}?language=en`)
  await page.getByRole('button', { name: 'Dag', exact: true }).click()
  // One input per Dutch choice, with the choice next to it: the number and order cannot drift.
  const lines = page.getByTestId('lines-translation')
  await expect(lines).toContainText('Zaterdag')
  await expect(lines).toContainText('Zondag')
  await lines.getByLabel('Translation of Zaterdag').fill('Saturday')
  await lines.getByLabel('Translation of Zondag').fill('Sunday')
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect.poll(async () => {
    const english = await (await page.request.get(`/api/collections/forms/${created.id}`, { params: { locale: 'en' } })).json() as { data: { fields: { options: string }[] } }
    return english.data.fields[0]!.options
  }).toBe(['Saturday', 'Sunday'].join('\n'))
})

test('translates the labels a Cards block shows', async ({ page }) => {
  await withHiddenEnglish(page.request)
  const created = await page.request.post('/api/pages', { data: { title: 'Kaartentaal', slug: `kaartentaal-${Date.now()}` } })
  const { id } = await created.json() as { id: string }
  await page.goto(`/pages/${id}`)
  const outline = page.getByTestId('outline')
  await outline.getByRole('button', { name: 'Add block' }).click()
  const picker = page.getByRole('dialog', { name: 'Add block' })
  await picker.getByPlaceholder(/Search/).fill('cards')
  await picker.getByPlaceholder(/Search/).press('Enter')
  await page.getByTestId('data-block-settings').getByRole('combobox').first().click()
  await page.getByRole('option', { name: 'Pages' }).click()
  await page.getByTestId('data-show').getByRole('textbox', { name: 'Label for Title' }).fill('Naam')
  await expect(page.getByTestId('autosave-status')).toHaveText(/Saved/, { timeout: 10_000 })

  // English: the source is fixed, but each label can be translated.
  await page.getByRole('combobox', { name: 'Language' }).click()
  await page.getByRole('option', { name: /^English/ }).click()
  await outline.getByRole('button', { name: /^Cards/ }).click()
  await expect(page.getByTestId('data-block-settings')).toHaveCount(0)
  const labels = page.getByTestId('show-labels')
  await expect(labels.getByRole('textbox').first()).toHaveValue('Naam')
  await labels.getByRole('textbox').first().fill('Name')
  await expect(page.getByTestId('autosave-status')).toHaveText(/Saved/, { timeout: 10_000 })

  type Shown = { data: { content: { props: { show: { field: string, label: string }[] } }[] } }
  const english = await (await page.request.get(`/api/collections/pages/${id}?locale=en`)).json() as Shown
  expect(english.data.content[0]!.props.show.find(item => item.field === 'title')!.label).toBe('Name')
  const dutch = await (await page.request.get(`/api/collections/pages/${id}`)).json() as Shown
  expect(dutch.data.content[0]!.props.show.find(item => item.field === 'title')!.label).toBe('Naam')
})

test('fits the editor bar at 1280px with a second language, and publishes from it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  const created = await page.request.post('/api/pages', {
    data: { title: 'Smalle balk', slug: `smalle-balk-${Date.now()}`, content: [{ id: 'gap', type: 'spacer', variant: 'space', props: { size: 'md' } }] }
  })
  const { id } = await created.json() as { id: string }
  await page.goto(`/pages/${id}`)
  await expect(page.getByRole('combobox', { name: 'Language' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Redo' })).toBeVisible()

  // History and Preview are in the menu below 2xl.
  await page.getByRole('button', { name: 'More actions' }).click()
  await expect(page.getByRole('menuitem', { name: 'History' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Preview' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)

  // Publish is clickable: nothing (like the inspector's header) lies over it.
  await page.getByRole('button', { name: 'Publish' }).click()
  await expect(page.getByText('Published', { exact: true }).first()).toBeVisible()
  const published = await (await page.request.get(`/api/pages/${id}`)).json() as { publishedVersionId: string | null }
  expect(published.publishedVersionId).not.toBeNull()
})
