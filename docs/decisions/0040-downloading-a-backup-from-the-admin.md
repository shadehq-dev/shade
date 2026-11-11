# 0040 — Downloading a backup from the admin

**Status: Proposed** (11 November 2026). Builds on [0035](0035-backups-with-a-tested-restore.md) (built-in backups,
point 9: a client who leaves can be handed the latest backup and its key), [0006](0006-accounts-roles-and-permissions.md)
(signing in again before a sensitive action), [0018](0018-privacy-and-the-european-market.md) (personal data) and
[0001](0001-what-shade-is.md) (point 7: a client can always leave). Once accepted, it amends 0035 (point 9) in the pull
request that builds it. The questions at the end are for Dimitri.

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
5. **Seen by every admin.** Each download is audited (`backups.download`: who, which backup, its size, the IP address)
   and emailed to every admin, as the security alerts are (0019 point 7), so a download nobody expected is noticed the
   same day.
6. **Limits.** One download at a time per instance, and at most five a day. A download that stops part way counts.
   While backups are not set up, there is nothing to download and no action.

## Rejected alternatives
- **A short-lived signed link straight to the bucket.** Less load on the API, but the link carries the bucket's
  signature, ends up in the browser's history and in proxies' logs, needs the bucket to be reachable from the client's
  network, and cannot check the parts' hashes on the way. Streaming through the API keeps all of that on the server.
- **Decrypting on the server, so the download opens without a key.** It turns any admin session (stolen, or an admin
  who is leaving on bad terms) into a full copy of everyone's personal data in the clear. The key staying out of the
  admin is what makes the download safe to offer.
- **Showing the key in the admin, after signing in again.** The same exposure one step later; see question 1.
- **Only the latest backup.** Simpler, but the backup a client wants is often the one from before a mistake.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| A stolen admin session downloads a backup | Signing in again with the password and a second factor; a five-minute ticket for one backup | to be built |
| An admin takes everyone's data | The file is encrypted and the key is not in the admin; every download is audited and emailed to all admins | to be built |
| A downloaded file left on a laptop | Encrypted with a key that is not with it | the existing encryption tests |
| The bucket's keys leaking to the browser | The API streams the parts; no signed link, no key in any answer | to be built |
| A part changed in the bucket handed over as good | Each part's size and hash checked against the manifest while it streams; a mismatch ends the download with an error | to be built |
| Downloads used to load the server or the bucket | One at a time per instance, five a day | to be built |

## Consequences
- A client's admins can keep their own copy without asking the operator, and the operator still holds the key.
- Leaving gets easier: the client downloads the backup, the operator sends the key, and the restore command's README
  explains the rest. The console's `handover` stays for operators.
- The API carries the download's bytes: a backup of a few gigabytes takes as long as the connection needs. The
  stream has no size limit of its own; the limits are per instance and per day.
- One new action (`backups.download`, also the audit entry) and one new email.

## Questions for Dimitri
1. **The key.** Never in the admin (proposed), or shown once after signing in again, emailed to all admins?
2. **Who.** Admins only, an action no custom role can get (proposed), or one an admin can give to a custom role?
3. **Which backups.** Any good backup still in the bucket (proposed), or only the latest?
4. **The limits.** One at a time and five a day (proposed): right for clients with a few gigabytes?
5. **Restoring from a download in the admin** (upload a backup, restore it) is not proposed: a restore stops the
   instance and replaces everything, which belongs on the server with the restore command. Agreed?
