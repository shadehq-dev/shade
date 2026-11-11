import { expect, test } from '../test.ts'

/*
 * The dashboard's modules (decision 0038): the built-in layout until someone arranges one, a member's own layout on
 * top of the instance default, and a module of a plugin that is off left out, and kept.
 */
test('shows the built-in layout, then the default, then a member\'s own, each in its order and sizes', async ({ page }) => {
  await page.request.delete('/api/dashboard/layout?scope=own')
  await page.request.delete('/api/dashboard/layout?scope=default')
  await page.goto('/')
  const modules = page.getByTestId('dashboard-modules')
  await expect(modules.getByTestId('module-core-greeting')).toBeVisible()

  // The instance default, set by an admin: what everyone without a layout of their own sees.
  const saved = await page.request.put('/api/dashboard/layout', { data: { scope: 'default', modules: [{ module: 'core:greeting', size: 'medium' }, { module: 'no-such-plugin:cards', size: 'small' }] } })
  expect(saved.ok()).toBe(true)
  await page.reload()
  await expect(modules.locator('> div')).toHaveCount(1)
  await expect(modules.getByTestId('module-core-greeting')).toHaveClass(/lg:col-span-6/)
  // The module of a plugin that isn't there is kept in the layout, and left out of the page.
  expect((await (await page.request.get('/api/dashboard/layout')).json()).modules).toHaveLength(2)

  // Their own, on top of it; resetting it brings the default back.
  expect((await page.request.put('/api/dashboard/layout', { data: { scope: 'own', modules: [{ module: 'core:greeting', size: 'wide' }] } })).ok()).toBe(true)
  await page.reload()
  await expect(modules.getByTestId('module-core-greeting')).toHaveClass(/lg:col-span-12/)
  await page.request.delete('/api/dashboard/layout?scope=own')
  await page.reload()
  await expect(modules.getByTestId('module-core-greeting')).toHaveClass(/lg:col-span-6/)
  await page.request.delete('/api/dashboard/layout?scope=default')
})
