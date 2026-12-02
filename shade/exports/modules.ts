/*
 * Core's first-party modules (decision 0019 points 2 and 3), one manifest each: its parts, by folder name, and whether
 * it is always on. Every part of core is in exactly one module, or is the kernel or an entry point. Pure data: the
 * architecture test reads this file statically (`scripts/architecture/features.ts`) and holds the code to it; a new
 * part joins a module here.
 */
import { defineModule, type ModuleManifest } from '../kernel/module.ts'

export const MODULES: readonly ModuleManifest[] = [
  defineModule({ name: 'team', parts: ['team'], always: true }),
  defineModule({ name: 'accounts', parts: ['accounts'], always: false }),
  defineModule({ name: 'settings', parts: ['settings'], always: true }),
  defineModule({ name: 'audit', parts: ['audit'], always: true }),
  defineModule({ name: 'privacy', parts: ['privacy', 'retention'], always: true }),
  defineModule({ name: 'consent', parts: ['consent'], always: false }),
  defineModule({ name: 'errors', parts: ['errors'], always: true }),
  // The queue's report and cancelling, and the data migrations' list with Pause, Resume and Retry: the screens and admin
  // actions over the kernel's jobs (the outbox, its relay and the data-migration runner are in `kernel/`).
  defineModule({ name: 'operations', parts: ['limits', 'status', 'upgrades', 'queue', 'data-migrations'], always: true }),
  defineModule({ name: 'backups', parts: ['backups'], always: true }),
  defineModule({ name: 'export', parts: ['instance-export'], always: true }),
  defineModule({ name: 'content', parts: ['entries', 'fields', 'paths', 'preview', 'presence', 'references', 'trash'], always: true }),
  // Data sources keep a switch of their own; every flavour has them on (the website package reads them).
  // `switch: true`: the module has its switch built; the other switched modules get theirs as they are ported.
  defineModule({ name: 'data', parts: ['data'], always: false, switch: true }),
  defineModule({ name: 'media', parts: ['media'], always: true }),
  defineModule({ name: 'search', parts: ['search'], always: false, switch: true }),
  defineModule({ name: 'delivery', parts: ['content-delivery'], always: true }),
  defineModule({ name: 'email', parts: ['email'], always: true }),
  defineModule({ name: 'notify', parts: ['notify'], always: false, switch: true }),
  defineModule({ name: 'channels', parts: ['channels'], always: false }),
  defineModule({ name: 'webhooks', parts: ['webhooks'], always: false, switch: true }),
  defineModule({ name: 'realtime', parts: ['realtime'], always: false, switch: true }),
  defineModule({ name: 'kv', parts: ['kv'], always: false }),
  defineModule({ name: 'files', parts: ['files'], always: false, switch: true }),
  defineModule({ name: 'cache', parts: ['cache'], always: false }),
  defineModule({ name: 'ai', parts: ['ai'], always: false }),
  defineModule({ name: 'admin-shell', parts: ['dashboard'], always: true }),
  defineModule({ name: 'plugins', parts: ['plugin-manager'], always: true }),
  defineModule({ name: 'programs', parts: ['programs'], always: false }),
  defineModule({ name: 'contacts', parts: ['contacts'], always: true }),
  // On wherever a flavour or a plugin needs it; it can't be switched off while it holds fiscal records within their retention period.
  defineModule({ name: 'business', parts: ['codes', 'fiscal-records', 'holds', 'lifecycle', 'locations', 'mailing-lists', 'money', 'numbering', 'tax', 'terms', 'time-rules'], always: false }),
  // Bound for the kernel (the fault boundary, provider readiness, the bus): modules of their own until each moves.
  defineModule({ name: 'health', parts: ['health'], always: true }),
  defineModule({ name: 'providers', parts: ['providers'], always: true }),
  defineModule({ name: 'events', parts: ['events'], always: true })
]
