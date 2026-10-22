import { createDb } from '@shadestack/core/db'
import { expect, test } from '../test'
import { testDatabaseUrl } from '../../scripts/test-database.mjs'
import { setUpEmail } from '../helpers'
import { e2eDatabaseName } from '../servers'

/**
 * What a user confirming their address on the site's account page leaves: a confirmed address. Written to this
 * worker's database directly, since the email with the link is never sent here (confirming itself, with the link and
 * the password, is tested in apps/api/src/routes/user-confirm.test.ts; an admin can't confirm by hand, decision
 * 0006).
 */
async function confirmLikeTheOwner(email: string): Promise<void> {
  const url = new URL(process.env.E2E_DATABASE_URL ?? testDatabaseUrl())
  url.pathname = `/${e2eDatabaseName(url.pathname.slice(1), test.info().parallelIndex)}`
  const db = createDb(url.toString(), { max: 1 })
  try {
    await db.$client.unsafe('update users set email_verified = true where email = $1', [email])
  } finally {
    await db.$client.end()
  }
}

/*
 * A plugin's routes for users (decision 0011), on the built API with core's user-probe fixture
 * installed as a package (e2e/server.ts): a user signs up and in on the user accounts' endpoints, as the site's
 * account page does, then keeps notes of their own through the plugin.
 */
test('a user keeps their own notes through a plugin, signed in, from the site only', async ({ page, playwright, baseURL }) => {
  // Users confirm their address by email: email first.
  await setUpEmail(page.request)
  expect((await page.request.put('/api/users/settings', { data: { enabled: true } })).ok()).toBe(true)
  const site = new URL(((await (await page.request.get('/api/settings')).json()) as { siteUrl: string }).siteUrl).origin

  // The user's own browser on the site: no editor's cookie, the site's origin on every request.
  const visitor = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { origin: site } })
  try {
    const email = `notes-${Date.now()}@voorbeeld.test`
    const password = 'een-lang-wachtwoord'
    expect((await visitor.post('/api/v1/visitor/auth/sign-up/email', { data: { name: 'Nora Notities', email, password } })).ok()).toBe(true)
    expect((await visitor.get('/api/v1/visitor/user-probe/notes')).status()).toBe(401)

    // Not confirmed yet: no sign-in. Then the user confirms their address.
    expect((await visitor.post('/api/v1/visitor/auth/sign-in/email', { data: { email, password } })).ok()).toBe(false)
    await confirmLikeTheOwner(email)
    const found = await (await page.request.get(`/api/users?search=${encodeURIComponent(email)}`)).json() as { items: { id: string }[] }
    expect((await visitor.post('/api/v1/visitor/auth/sign-in/email', { data: { email, password } })).ok()).toBe(true)

    const added = await visitor.post('/api/v1/visitor/user-probe/notes', { data: { text: 'Fiets poetsen' } })
    expect(added.status()).toBe(200)
    const notes = await (await visitor.get('/api/v1/visitor/user-probe/notes')).json() as { text: string }[]
    expect(notes.map(note => note.text)).toEqual(['Fiets poetsen'])

    // Another site cannot add a note with the user's cookie.
    const forged = await visitor.post('/api/v1/visitor/user-probe/notes', { data: { text: 'Gestolen' }, headers: { origin: 'https://evil.example' } })
    expect(forged.status()).toBe(403)
    // The note is part of the user's own data.
    const own = await (await visitor.get('/api/v1/visitor/account/data')).json() as { kinds: { key: string, records: { text: string }[] }[] }
    expect(own.kinds.find(kind => kind.key === 'user-probe.notes')?.records.map(record => record.text)).toEqual(['Fiets poetsen'])

    // An editor's session is no user's, and a user route never answers on the admin's mount.
    expect((await page.request.get('/api/v1/visitor/user-probe/notes')).status()).toBe(401)
    expect((await page.request.get('/api/plugins/user-probe/notes')).status()).toBe(404)

    // Frontends get the route from the OpenAPI document, under the user's session.
    const doc = await (await visitor.get('/api/v1/openapi.json')).json() as { paths: Record<string, Record<string, { security: unknown[] }>> }
    expect(doc.paths['/api/v1/visitor/user-probe/notes']?.get?.security).toEqual([{ userSession: [] }])

    // Once the account is deleted, its session reaches nothing (the notes went with it: on delete cascade).
    expect((await page.request.delete(`/api/users/${found.items[0]!.id}`)).ok()).toBe(true)
    expect((await visitor.get('/api/v1/visitor/user-probe/notes')).status()).toBe(401)
  } finally {
    await visitor.dispose()
  }
})
