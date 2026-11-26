import { createEntry, definePlugin, listEntries, parseInput, publishEntry } from '@shadestack/plugin-sdk/server'
import * as z from 'zod'

const limit = { limit: 60, windowMs: 60_000, key: 'ip' } as const
const Title = z.object({ title: z.string().trim().min(1).max(100) })
/** The posts it reads and adds: the entry-probe fixture's, which it shares with the plugins that require it (decision 0012). */
const POSTS = 'entry-probe-posts'
const slugOf = (title: string) => `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${Date.now().toString(36)}`

/**
 * A fixture of core's tests (decision 0011): a plugin that reads and writes posts through the SDK's content services
 * as itself, in its public and account routes and its job, with exactly the grants it declares in `uses`. It may read
 * and add posts, never publish them. The API's tests load it; no instance ever has it.
 */
export default definePlugin({
  name: 'content-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin reading and adding posts as itself.',
  // What it may do (decision 0011): what its parts need, declared.
  capabilities: { http: {}, schedule: {}, accounts: {} },
  requires: { 'entry-probe': '^0.1.0' },
  uses: ['collections.entry-probe-posts.read', 'collections.entry-probe-posts.create'],
  server: {
    routes: [
      { method: 'GET', path: '/posts', auth: 'public', rateLimit: limit, handler: async (ctx) => {
        const posts = await listEntries(ctx, POSTS, { perPage: 10 })
        return { total: posts.total, actor: ctx.actor }
      } },
      { method: 'POST', path: '/posts', auth: 'public', rateLimit: limit, handler: async (ctx, request) => {
        const { title } = parseInput(Title, request.body)
        const post = await createEntry(ctx, POSTS, { data: { title, slug: slugOf(title) } })
        return { id: post.id }
      } },
      // Not in `uses`: the plugin's actor is refused (403).
      { method: 'POST', path: '/posts/:id/publish', auth: 'public', rateLimit: limit, handler: async (ctx, request) => {
        const post = await publishEntry(ctx, POSTS, request.params.id ?? '', {})
        return { status: post.meta.status }
      } },
      { method: 'GET', path: '/mine', auth: 'account', handler: async (ctx) => {
        const posts = await listEntries(ctx, POSTS, { perPage: 1 })
        return { total: posts.total, actor: ctx.actor }
      } }
    ]
  },
  schedules: [
    { name: 'write-post', intervalMs: 3_600_000, run: async (ctx) => {
      await createEntry(ctx, POSTS, { data: { title: 'Written by a job', slug: slugOf('job') } })
    } }
  ]
})
