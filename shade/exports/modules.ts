/*
 * Core's first-party modules (decision 0019 points 2 and 3), one manifest each: its parts, by folder name, and whether
 * it is always on. Every part of core is in exactly one module, or is the kernel or an entry point. Pure data: the
 * architecture test reads this file statically (`scripts/architecture/features.ts`) and holds the code to it; a new
 * part joins a module here.
 *
 * A ported module has a folder of its own, `shade/modules/<module>/`, holding its parts as subfolders (RS9a): the
 * part-to-module map is read from that folder, and the `parts` lists here keep naming them for the test. A module's
 * console commands register here too (`commands`), one `apps/api/src/console/<command>.ts` each.
 */
import { defineModule, type ModuleManifest } from '../kernel/module.ts'

export const MODULES: readonly ModuleManifest[] = [
  defineModule({ name: 'team', parts: ['team'], always: true }),
  defineModule({ name: 'accounts', parts: ['accounts'], always: false, switch: true }),
  defineModule({ name: 'settings', parts: ['settings'], always: true, commands: ['settings'] }),
  defineModule({ name: 'audit', parts: ['audit'], always: true }),
  defineModule({ name: 'privacy', parts: ['privacy', 'retention'], always: true }),
  defineModule({ name: 'consent', parts: ['consent'], always: false, switch: true }),
  defineModule({ name: 'errors', parts: ['errors'], always: true }),
  // The queue's report and cancelling, the data migrations' list with Pause, Resume and Retry, and the modules' health
  // and the outside services: the screens and admin actions over the kernel's jobs and fault boundary (the outbox, its
  // relay, the data-migration runner and the health round are in `kernel/`).
  defineModule({ name: 'operations', parts: ['limits', 'status', 'upgrades', 'queue', 'data-migrations', 'health'], always: true }),
  defineModule({ name: 'backups', parts: ['backups'], always: true }),
  defineModule({ name: 'export', parts: ['instance-export'], always: true }),
  defineModule({ name: 'content', parts: ['entries', 'fields', 'paths', 'preview', 'presence', 'references', 'trash'], always: true }),
  // Data sources keep a switch of their own; every flavour has them on (the website package reads them).
  // Every module that is not always on has its switch built (RS10e: programs, channels, kv and consent got theirs).
  defineModule({ name: 'data', parts: ['data'], always: false, switch: true }),
  defineModule({ name: 'media', parts: ['media'], always: true }),
  defineModule({ name: 'search', parts: ['search'], always: false, switch: true }),
  defineModule({ name: 'delivery', parts: ['content-delivery'], always: true }),
  defineModule({ name: 'email', parts: ['email'], always: true }),
  defineModule({ name: 'notify', parts: ['notify'], always: false, switch: true }),
  defineModule({ name: 'channels', parts: ['channels'], always: false, switch: true }),
  defineModule({ name: 'webhooks', parts: ['webhooks'], always: false, switch: true }),
  defineModule({ name: 'realtime', parts: ['realtime'], always: false, switch: true }),
  defineModule({ name: 'kv', parts: ['kv'], always: false, switch: true }),
  defineModule({ name: 'files', parts: ['files'], always: false, switch: true }),
  defineModule({ name: 'cache', parts: ['cache'], always: false, switch: true }),
  defineModule({ name: 'ai', parts: ['ai'], always: false, switch: true }),
  defineModule({ name: 'admin-shell', parts: ['dashboard'], always: true }),
  defineModule({ name: 'packages', parts: ['packages'], always: true }),
  defineModule({ name: 'programs', parts: ['programs'], always: false, switch: true }),
  defineModule({ name: 'contacts', parts: ['contacts'], always: true }),
  // On wherever a flavour or a module needs it; it can't be switched off while it holds fiscal records within their retention period (RS10a: switch built, the fiscal-records guard on the generic switch-off hook).
  defineModule({ name: 'business', parts: ['codes', 'country', 'fiscal-records', 'holds', 'lifecycle', 'locations', 'mailing-lists', 'money', 'numbering', 'tax', 'terms', 'time-rules'], always: false, switch: true }),
  // The country contract's first country module (decision 0019 point 2.5, RS10b): on, it registers the Netherlands' rules; several country modules may be on at once.
  defineModule({ name: 'country-nl', parts: ['country-nl'], always: false, switch: true })
]
