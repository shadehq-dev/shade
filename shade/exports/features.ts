/*
 * Every core feature's manifest (decision 0004, point 20.4), so the kernel knows which of them an admin can switch off
 * (point 5; `kernel/features.ts`). Each `feature.ts` is pure data. Loaded with the manifest parts (`manifest-parts.ts`), so every
 * entry that loads plugins has it. A new feature adds its line here; the architecture test refuses a feature missing from it.
 */
import { registerFeatures } from '../kernel/features.ts'
import ai from '../features/ai/feature.ts'
import audit from '../features/audit/feature.ts'
import backups from '../features/backups/feature.ts'
import cache from '../features/cache/feature.ts'
import consent from '../features/consent/feature.ts'
import codes from '../business/codes/feature.ts'
import contacts from '../business/contacts/feature.ts'
import dashboard from '../features/dashboard/feature.ts'
import data from '../features/data/feature.ts'
import dataMigrations from '../features/data-migrations/feature.ts'
import email from '../features/email/feature.ts'
import entries from '../features/entries/feature.ts'
import errors from '../features/errors/feature.ts'
import events from '../features/events/feature.ts'
import files from '../features/files/feature.ts'
import fiscalRecords from '../business/fiscal-records/feature.ts'
import health from '../features/health/feature.ts'
import instanceExport from '../features/instance-export/feature.ts'
import upgrades from '../features/upgrades/feature.ts'
import kv from '../features/kv/feature.ts'
import lifecycle from '../business/lifecycle/feature.ts'
import limits from '../features/limits/feature.ts'
import holds from '../business/holds/feature.ts'
import timeRules from '../business/time-rules/feature.ts'
import mailingLists from '../business/mailing-lists/feature.ts'
import locations from '../business/locations/feature.ts'
import media from '../features/media/feature.ts'
import money from '../business/money/feature.ts'
import notify from '../features/notify/feature.ts'
import numbering from '../business/numbering/feature.ts'
import paths from '../features/paths/feature.ts'
import pluginManager from '../features/plugin-manager/feature.ts'
import presence from '../features/presence/feature.ts'
import preview from '../features/preview/feature.ts'
import privacy from '../features/privacy/feature.ts'
import programs from '../features/programs/feature.ts'
import status from '../features/status/feature.ts'
import providers from '../features/providers/feature.ts'
import contentDelivery from '../features/content-delivery/feature.ts'
import queue from '../features/queue/feature.ts'
import references from '../features/references/feature.ts'
import realtime from '../features/realtime/feature.ts'
import retention from '../features/retention/feature.ts'
import search from '../features/search/feature.ts'
import settings from '../features/settings/feature.ts'
import tax from '../business/tax/feature.ts'
import team from '../features/team/feature.ts'
import terms from '../business/terms/feature.ts'
import trash from '../features/trash/feature.ts'
import accounts from '../features/accounts/feature.ts'
import webhooks from '../features/webhooks/feature.ts'
import channels from '../features/channels/feature.ts'
import fields from '../fields/feature.ts'

registerFeatures({
  ai,
  audit,
  backups,
  cache,
  consent,
  codes,
  contacts,
  dashboard,
  data,
  'data-migrations': dataMigrations,
  email,
  entries,
  errors,
  events,
  files,
  'fiscal-records': fiscalRecords,
  health,
  'instance-export': instanceExport,
  upgrades,
  kv,
  lifecycle,
  limits,
  holds,
  'time-rules': timeRules,
  'mailing-lists': mailingLists,
  locations,
  media,
  money,
  notify,
  numbering,
  paths,
  'plugin-manager': pluginManager,
  presence,
  preview,
  privacy,
  programs,
  status,
  providers,
  'content-delivery': contentDelivery,
  queue,
  references,
  realtime,
  retention,
  search,
  settings,
  tax,
  team,
  terms,
  trash,
  accounts,
  webhooks,
  channels,
  fields
})
