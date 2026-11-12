# 0040 — Downloading a backup from the admin

**Status: Accepted** (11 November 2026; proposed the same day). Built (11 November 2026). Dimitri answered its questions on
11 November 2026 (see *Answered*). Builds on [0035](0035-backups-with-a-tested-restore.md) (built-in backups,
point 9: a client who leaves can be handed the latest backup and its key), [0006](0006-accounts-roles-and-permissions.md)
(signing in again before a sensitive action), [0018](0018-privacy-and-the-european-market.md) (personal data) and
[0001](0001-what-shade-is.md) (point 7: a client can always leave). It amends 0035 (points 6 and 9) in the pull
request that builds it.

## Context
SHADE takes encrypted backups into a bucket the operator owns (0035). Today only whoever runs the server can get one
out:

- the console command `node console/restore.mjs handover <folder>`, on the server, copies the latest good backup into a
  folder, still encrypted, with a README on restoring it;
- anyone with the bucket's keys can download the encrypted parts directly.

The admins of an instance often have neither. On a hosted instance the client's own admins see the Backups card (last
good backup, the runs, Back up now) but cannot take a copy home. A copy of their own, outside the operator's bucket, is
what a client wants before a big change, for their own records, or when they leave.

A backup holds everything: every entry, every form submission, the team, the audit log, the private files. It is
encrypted with `SHADE_BACKUP_KEY`, which lives in the server's environment only, on purpose (0035 point 3): the admin
never holds it, so a stolen admin session cannot open a backup.

## Decision
1. **A Download action per backup** on the Backups card, beside each good backup that is still in the bucket. Only for
   team members allowed the new action `backups.download`, which only the admin role has. It cannot be given to a custom
   role.
2. **Sign in again first.** Downloading asks for the password and the second factor, as approving a plugin does (0006):
   a ticket for five minutes, used once, for this one backup.
3. **The backup as it is, still encrypted.** The download is one `.tar` file (not compressed: the parts are encrypted,
   so compressing does nothing) holding the manifest and every part exactly as they are in the bucket, plus a
   `README.md` on restoring it with the restore command. The API streams it from the bucket to the browser, checking
   each part's size and hash against the manifest on the way; a part that does not match ends the download with an
   error, and nothing incomplete looks finished. The bucket's keys never leave the server.
4. **The key is not in the admin.** The download is useless without `SHADE_BACKUP_KEY`, and the admin never shows it.
   The card says so next to the action: "To open it you need the backup key. Ask whoever runs your server." The
   operator hands the key over separately, as 0035 point 9 says.
5. **Seen by every admin.** Each download is audited (`backups.download`: who, which backup, its size, and the IP address as a keyed hash, `ipHash`, like a sign-in, never in clear; amended by [0046](0046-exporting-the-audit-log.md))
   and emailed to every admin, as the security alerts are (0019 point 7), so a download nobody expected is noticed the
   same day.
6. **Limits.** One download at a time per instance, and at most five a day. A download that stops part way counts.
   While backups are not set up, there is nothing to download and no action.
7. **Restoring a download happens on the server, with the restore command** (0035 point 6), never in the admin. The
   command gains `--from <file>`: it reads the downloaded `.tar` as one more source beside the bucket, with everything
   else as it is (every part's hash and encrypted frame checked before anything changes, an empty database or
   `--replace` with the instance's name typed back, the result compared with the manifest, the erasures made after the
   backup listed). With `--from` it needs `SHADE_BACKUP_KEY` and none of the bucket's settings, so a client who leaves
   restores on a new server of their own; the `.tar`'s README gives that command. It also restores a download whose
   backup the retention has since removed from the bucket.

## Rejected alternatives
- **A short-lived signed link straight to the bucket.** Less load on the API, but the link carries the bucket's
  signature, ends up in the browser's history and in proxies' logs, needs the bucket to be reachable from the client's
  network, and cannot check the parts' hashes on the way. Streaming through the API keeps all of that on the server.
- **Decrypting on the server, so the download opens without a key.** It turns any admin session (stolen, or an admin
  who is leaving on bad terms) into a full copy of everyone's personal data in the clear. The key staying out of the
  admin is what makes the download safe to offer.
- **Showing the key in the admin, after signing in again.** The same exposure one step later (answer 1).
- **Only the latest backup.** Simpler, but the backup a client wants is often the one from before a mistake.
- **Uploading a backup in the admin and restoring it there.** A restore empties the database, so the command runs with
  the API stopped: a button would stop the instance from inside itself and could not say how a half-done restore went.
  It is also the most destructive action there is, which a stolen admin session should never reach, the admin has no
  key to open the backup with (answer 1), and an upload of gigabytes through the admin times out. A file already on
  the server has none of these.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| A stolen admin session downloads a backup | Signing in again with the password and a second factor; a five-minute ticket for one backup | to be built |
| An admin takes everyone's data | The file is encrypted and the key is not in the admin; every download is audited and emailed to all admins | to be built |
| A downloaded file left on a laptop | Encrypted with a key that is not with it | the existing encryption tests |
| The bucket's keys leaking to the browser | The API streams the parts; no signed link, no key in any answer | to be built |
| A part changed in the bucket handed over as good | Each part's size and hash checked against the manifest while it streams; a mismatch ends the download with an error | to be built |
| Downloads used to load the server or the bucket | One at a time per instance, five a day | to be built |
| A changed or forged file given to `restore --from` | Each part's hash and every encrypted frame checked with the instance's key before the database is touched; a file not made with that key does not open | to be built (the checks are 0035's, tested) |

## Consequences
- A client's admins can keep their own copy without asking the operator, and the operator still holds the key.
- Leaving gets easier: the client downloads the backup, the operator sends the key, and the client restores it on a
  server of their own with `restore --from` (point 7), as the `.tar`'s README explains. The console's `handover` stays
  for operators.
- The API carries the download's bytes: a backup of a few gigabytes takes as long as the connection needs. The
  stream has no size limit of its own; the limits are per instance and per day.
- One new action (`backups.download`, also the audit entry) and one new email.

## Answered (11 November 2026)
1. **The key** stays out of the admin, always. Signing in again with the second factor, and the audit entry and email
   to every admin, are right as proposed.
2. **Who:** admins only; no custom role can be given `backups.download`.
3. **Which backups:** any good backup still in the bucket.
4. **The limits:** one download at a time per instance and five a day, as proposed.
5. **Restoring a download:** on the server, by the restore command with `--from <file>` (point 7), not by an upload
   in the admin (see *Rejected alternatives*).

## As built (11 November 2026)

Every point, in one pull request. No migration: the limits are in Redis, the record in the audit log. Where the code is:
`shade/features/backups/README.md`.

1. **The action** `backups.download` (`CORE_ACTIONS`): the admin role only; never assignable to a custom role, never a
   plugin's, an automation token's or MCP's. The Backups card lists the good backups still in the bucket (`GET
   /api/backups/downloads`, which reads every manifest), each with Download. The routes take a session only.
2. **Signing in again**: `confirmBackupDownload`, with `confirmIdentity` as plugin approvals and services use it; a ticket
   in the cache for five minutes, bound to the admin, the session and the backup, taken (used up) by the download. Tries
   are limited as approvals' are: 5 in 15 minutes per admin, every try counted.
3. **The `.tar`**: SHADE's own writer, `shade/kernel/tar.ts` (ustar, with GNU's base-256 size for a part of 8 GiB or
   more; streamed, each body exactly its declared size, no
   dependency), for 0044 to reuse. The archive holds `README.md` and `<backup>/manifest.json.enc` and every part as stored,
   the layout of the console's handover. The download is a form post (`POST /api/backups/:id/download` with the ticket), so
   the browser saves the file as it streams instead of holding it in memory; the answer has the exact `content-length`.
   Each part is hashed and counted on the way; a mismatch ends the stream with an error (and an error log entry,
   `backups: download`), so the browser shows the download as failed.
4. **The key** is in no answer and in no screen; the dialog and the README say who has it.
5. **Seen by every admin**: audited before the first byte (`backups.download`, with the size and `ipHash`, the vault's
   keyed hash), and emailed to every active admin in their own language, with the site's name. The download is refused
   (CONFLICT) until email is set up, and the dialog says so.
6. **Limits**: a lease `backups.download` (renewed while it streams, given back when the stream ends, fails or the
   browser stops reading) and a counter of five in 24 hours, counted at the start.
7. **`restore --from <file>`** (`check --from` too): `apps/api/src/console/tar-source.ts` reads the `.tar` as a read-only
   backup target, so every check is the bucket's. The command then needs `SHADE_BACKUP_KEY` and none of the bucket's
   settings; with a key and no `SHADE_BACKUP_URL` the console no longer refuses the configuration. A file that is no tar,
   one cut short or one holding more than one backup is refused before the database is touched.

The e2e spec (`e2e/tests/backup-download.spec.ts`) drives the card with the bucket's answers given in the browser, since
the test instance has no bucket; the stream itself is tested through the API with a fake bucket.

## History
- 11 November 2026: proposed and accepted by Dimitri.
- 11 November 2026: built.
- 11 November 2026: point 5 amended by 0046: the IP is kept as a keyed hash in this entry, not in every audit entry.
- 12 November 2026: refused until email is set up, so every admin is always told (Dimitri's review of the As built choices).
