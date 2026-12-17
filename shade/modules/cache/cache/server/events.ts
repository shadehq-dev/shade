import { subscribe } from '../../../../kernel/events/index.ts'
import { clearContentTags, entryTags } from './cache.ts'

/*
 * The cache hears the content events on the bus (decision 0007 point 3): core clears the content tags when that
 * content changes, as an immediate subscription — after the change commits, before the answer — with its repair:
 * a clear that could not be made (Redis down) is owed, and every cached value reads as a miss once Redis answers
 * again (`settleContentClears`, which moves the content epoch on). The features that change content emit their
 * catalogue event and name no cache function.
 */

/** What puts a lost clear right: the owed epoch, which every cached value keeps. */
const REPAIR = 'a clear that could not be made is owed: every cached value reads as a miss once Redis answers again'

// An entry changed: its own and its collection's tags go.
for (const verb of ['saved', 'published', 'unpublished', 'deleted'] as const) {
  subscribe(`entries.entry.${verb}`, 'cache.entries', async (ctx, event) => {
    const { collection } = event.data as { collection: string }
    await clearContentTags(ctx, entryTags(collection, event.subject.id))
  }, { feature: 'cache', delivery: 'immediate', repair: REPAIR })
}

// A media file was uploaded or changed (its alt text, its file, its place in the trash): the `media` tag goes.
for (const name of ['media.file.uploaded', 'media.file.changed'] as const) {
  subscribe(name, 'cache.media', async (ctx) => {
    await clearContentTags(ctx, ['media'])
  }, { feature: 'cache', delivery: 'immediate', repair: REPAIR })
}

// The site settings were saved: the `site` tag goes.
subscribe('settings.settings.saved', 'cache.settings', async (ctx) => {
  await clearContentTags(ctx, ['site'])
}, { feature: 'cache', delivery: 'immediate', repair: REPAIR })
