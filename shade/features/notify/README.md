# Notify

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

How it works, and its rules: [Notify](https://docs.shadehq.dev/developers/notify) in the developer docs.

## Code

- `shade/features/notify/server/notify.sql.ts`: `notifications` (plugin, key, channel, recipient, subject, body,
  reply-to, send time, status, sent time, error); `0046_notify_sending_state` adds
  `sending`: a try claims a planned notification as `sending` (its sent time the claim time) and settles it `sent`,
  `skipped` or `failed` only once the channel answered. A failure that is no refusal (the database) puts it back to
  `scheduled` and its job tries again, a failing `notify` check too (only the capability's own refusal skips it); a
  claim left by a try that was cut off is taken over after 5 minutes.
- `shade/features/notify/server/notify.ts` (foundation): `notify`, `cancelNotification`, `notifyQueue`,
  `sendDueNotifications` (sends what is due at once and takes its jobs back: tests), `forgetNotifications`
  (uninstalling), `scheduledNotifications`.
- `shade/features/notify/server/kept-data.ts`: its personal data and retention kinds.
- The plugin SDK's server entry exports `notify`, `cancelNotification` and the type `NotificationMessage`; the testing
  entry `sendDueNotifications`.

## The switch

Optional (`optional: true` in `feature.ts`): an admin switches it off under Settings, Features (decision 0004 point 20.5, `features/settings/server/features.ts`, `kernel/features.ts`). Off: The queue `notify.send` carries `feature: 'notify'`, so planned notifications wait in the outbox; a plugin's call into the capability is refused with NOT_FOUND (`CapabilityDefinition.feature`). Tables and rows stay. Tested in `test/features/settings/server/features.test.ts` and `e2e/tests/features.spec.ts`.

## Tests

- `shade/test/features/notify/server/notify.test.ts` (Postgres): at once or kept for its time, moved by its key, sent once
  when due (two workers at the same moment); called off, nothing when its change rolls back, skipped while the plugin
  is off, or when notify is refused (a failing check tried again); a plugin without the capability, core's contexts, a planned one without a key and odd messages refused;
  found and erased with a person, and gone with the plugin; marked sent only once it went (a send cut off midway goes
  later, one still being sent is not sent twice).
- The appointments plugin: `shade-plugin-appointments` `test/server/service.test.ts`, "plans a reminder with each booking,
  sends it a day before, and calls it off when the appointment is cancelled".
