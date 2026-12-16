import { registerPersonalData } from '../../../../features/privacy/server/index.ts'

/*
 * What the search keeps about people (decision 0008 point 12): the text of entries, as a copy that follows them. It lists
 * nothing of its own and erases nothing of its own: a person's text is found and erased where the entry keeps it, and
 * the index follows the entry (a save, an unpublish or a delete queues the entry's job, which writes or removes its
 * rows). It is registered so the privacy screen says the index is derived data, not another place to look.
 */
registerPersonalData({
  key: 'search-index',
  label: 'privacy.kinds.searchIndex',
  find: async () => [],
  erase: async () => 0
})
