import { registerKeptVersions } from '../../entries/server/index.ts'
import { versionsAwaitingPublishIn } from './waiting.ts'

// The versions releases, schedules and reviews wait to publish stay through the versions' retention (decision 0012),
// however old: the entries' purge asks for them here (cleanup step 5).
registerKeptVersions(versionsAwaitingPublishIn)
