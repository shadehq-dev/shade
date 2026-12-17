# Notify

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

How it works, and its rules: [Notify](https://docs.shadehq.dev/developers/notify) in the developer docs.

## Code

- `shade/modules/notify/notify/server/notify.sql.ts`: `notifications` (module, key, recipient, subject, body,
  reply-to, send time, status, sent time, the notification methods it went through (`methods`), error); `0046_notify_sending_state` adds
  `sending`: a try claims a planned notification as `sending` (its sent time the claim time) and settles it `sent`,
  `skipped` or `failed` only once the notification method answered. A failure that is no refusal (the database) puts it back to
  `scheduled` and its job tries again, a failing `notify` check too (only the capability's own refusal skips it); a
  claim left by a try that was cut off is taken over after 5 minutes.
- `shade/modules/notify/notify/server/methods.ts` (decision 0002 point 9.6): the notification method registry (`registerNotificationMethod`).
  A notification method names the provider behind it in the provider registry and is usable while that provider is ready
  (`isMethodReady`); every notification method but email needs the person's opt-in (`needsOptIn`). `email-method.ts` registers
  email, the first notification method, on the email service's `sendEmail`.
- `shade/modules/notify/notify/server/preferences.sql.ts` and `preferences.ts`: `notification_method_choices` (account id, method,
  when chosen: the person's opt-in), kept by account id without a foreign key, found, downloaded and erased with the
  person and deleted with their account (`registerAccountData`). `notifyChoices` and `chooseNotificationMethods` read and
  write only the choice of the signed-in account of the module's account route (`requestAccountOf`), among the notification methods the
  module declares; another module's notification methods stay as chosen.
- `shade/modules/notify/notify/server/notify.ts` (the `notify` module): `routeFor` decides a message's notification methods when it goes (at
  once, or when a planned one is due): the person's chosen notification methods (email when none), each declared by the module,
  ready and opted into; none of them falls back to email (written on the row), and nothing at all is a CONFLICT at
  once and `failed` when planned. Files go by email only. `notify`, `cancelNotification`, `notifyQueue`,
  `sendDueNotifications` (sends what is due at once and takes its jobs back: tests), `forgetNotifications`
  (uninstalling), `scheduledNotifications`.
- `shade/modules/notify/notify/server/kept-data.ts`: its personal data and retention kinds (`notifications`: found and
  erased with the person a message is for; sent, called off or skipped ones purged after 30 days by default, at least 7).
- `notify(ctx, message, { key, at })` sends now, or keeps the message under the module's own key to send at `at`, as a
  job of core's queue `notify.send` (decision 0007 point 8.3); the same key again moves it, or, with a time that has passed, sends it now and calls the planned one off.
- Untrusted modules (decision 0011 point 21): `notify.admins { subject, text, at?, key? }` on the sandbox bridge (the
  `shade` module's `notify.toAdmins`), one notification per active admin, at most 50, under `<key>:<admin id>`, and
  `notify.cancel { key }` (`modules/packages/packages/server/untrusted.ts`).
- The module SDK's server entry exports `notify`, `cancelNotification` and the type `NotificationMessage`, and,
  experimental, `notifyChoices`, `chooseNotificationMethods` and `NotificationMethodChoice`; the testing entry
  `sendDueNotifications`.

## The switch

Switchable (`switch: true` in `shade/exports/modules.ts`): an admin switches it off under Settings, Modules (decision 0003 point 20.5, `modules/settings/settings/server/module-switches.ts`, `kernel/module-switch.ts`). Off: The queue `notify.send` carries `feature: 'notify'`, so planned notifications wait in the outbox; a module's call into the capability is refused with NOT_FOUND (`CapabilityDefinition.feature`). Tables and rows stay. Tested in `test/modules/settings/settings/server/module-switches.test.ts` and `e2e/tests/modules.spec.ts`.

## Tests

- `shade/test/modules/notify/notify/server/notify.test.ts`, notification methods: never a notification method the person did not opt into, the
  person's choice decided when it goes and only among the module's notification methods, files by email only, the fallback to
  email when a chosen notification method is not ready, a visible failure when nothing can take it, a notification method name checked in the
  capability.
- `shade/test/modules/notify/notify/server/preferences.test.ts` (Postgres): offered notification methods and the default, another
  module's choice left alone, every spoofed choice refused (another account's id, no request account, another module's
  context, a notification method not offered, no notify), found, erased and deleted with the account.
- `shade/test/modules/notify/notify/server/notify.test.ts` (Postgres): at once or kept for its time, moved by its key, sent once
  when due (two workers at the same moment); called off, nothing when its change rolls back, skipped while the module
  is off, or when notify is refused (a failing check tried again); a module without the capability, core's contexts, a planned one without a key and odd messages refused;
  found and erased with a person, and gone with the module; marked sent only once it went (a send cut off midway goes
  later, one still being sent is not sent twice).
- The appointments module: `shade-plugin-appointments` `test/server/service.test.ts`, "plans a reminder with each booking,
  sends it a day before, and calls it off when the appointment is cancelled", and "lets a signed-in visitor choose their reminders' notification methods, only their own, and the reminder
  goes through them" (the routes `/my/reminders`).
