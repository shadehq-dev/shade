import * as z from 'zod'
import { defineEvent } from '../../../../kernel/events/index.ts'

/*
 * The event settings sends (decision 0014): `settings.settings.saved`, written in the save's transaction, naming the
 * paths that changed. The modules' cache hears it and clears its `site` tag (decision 0007 point 3); no external view.
 */

/** What a save of the site settings stores: the paths of the values that changed. */
const SettingsSavedData = z.strictObject({ changed: z.array(z.string()) })
export type SettingsSavedData = z.infer<typeof SettingsSavedData>

declare module '../../../../kernel/events/shared' {
  interface EventPayloads {
    'settings.settings.saved': SettingsSavedData
  }
}

defineEvent({
  name: 'settings.settings.saved',
  source: 'settings',
  description: 'The site settings were saved',
  data: SettingsSavedData,
  // Audited by the bus when emitted (decision 0019 point 9, RS4c): the save's own `settings.update` entry.
  audit: { action: 'settings.update', summary: () => 'Updated the site settings' }
})
