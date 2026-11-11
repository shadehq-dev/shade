# 0037 — Our own S3 client

**Status: Accepted** (11 November 2026; proposed 10 November 2026), **built** the same day. Dimitri answered its questions on 11 November 2026. Builds on [0005](0005-collections-fields-languages-and-media.md) (media
storage behind `FilesDriver`; S3 through `@aws-sdk/client-s3`) and
[0035](0035-backups-with-a-tested-restore.md) (point 1, backups uploaded with the same S3 client). Once accepted, it
amends [0005](0005-collections-fields-languages-and-media.md) (the S3 point, its rejected alternative "our own S3
signer" and the consequence about the image carrying the AWS SDK) and
[0035](0035-backups-with-a-tested-restore.md) (point 1) in the pull request that builds it.

## Context
The S3 driver (`shade/features/media/server/files/s3.ts`) uses four operations of `@aws-sdk/client-s3`: PutObject,
GetObject, DeleteObject and HeadObject. It already turns off the SDK's default checksums (some S3-compatible services
refuse them), sets its own timeout and retries, and turns the SDK's errors into its own. It imports the SDK on the
first call because the SDK is slow to load.

For those four operations, every instance installs 26 packages (`@aws-sdk/*`, `@smithy/*`, `@aws-crypto/*` and what
they pull in), about 8 MB on disk. That includes instances that store media on the local volume and never call S3.
Each of those packages is code that runs with the API's full rights, is checked by the dependency audit on every
change (`pnpm security:audit`, [0019](0019-errors-alerts-and-security-testing.md)) and has to be updated.

[0005](0005-collections-fields-languages-and-media.md) considered writing our own signer and turned it down: the SDK
is maintained by AWS, Cloudflare recommends it for R2, and a developer taking over an instance knows it. Those points
still hold. What has changed is that SHADE's repositories become public at the first stable release
([0020](0020-releases-licence-and-names.md)), so every package SHADE pulls in is something to check and defend in
the open. The signing that the SDK does for us is
AWS Signature Version 4: a published algorithm with published test vectors, and the same on every S3-compatible
service.

## Decision
1. **SHADE signs its own S3 requests.** `files/s3.ts` keeps `FilesDriver` and its options (`bucket`, `region`,
   `endpoint`, `forcePathStyle`, the keys, `publicBaseUrl`, `prefix`) and makes the four calls itself with `fetch`.
   A small signer beside it (`files/s3-signing.ts`) implements AWS Signature Version 4 for S3 with `node:crypto`: the
   canonical request, the string to sign, the derived signing key and the `Authorization` header, with
   `x-amz-content-sha256` set to the SHA-256 of the body (bodies are already in memory).
2. **The same behaviour as today.** Path-style or virtual-hosted addresses as configured; `Cache-Control` and the SVG's
   `Content-Disposition: attachment` on upload; a missing key is `null` from `get`, `false` from `exists` and fine for
   `delete`; a 30-second timeout per attempt; at most three attempts, retried only after a network error or a 5xx or
   429 answer, with a short backoff. No checksum headers beyond the content hash, which every S3-compatible service
   accepts.
3. **Errors** name the action, the key, the HTTP status and S3's error code, read from the `<Code>` element of the
   error body with a pattern (no XML parser); HEAD answers carry no body, so its errors have the status only. Never the
   credentials, the signature or the request's headers.
4. **Only static keys.** Credentials come from `STORAGE_S3_*`, as they do today. The AWS SDK's credential chain
   (instance roles, SSO, profile files) is not rebuilt; SHADE never used it.
5. **Tests.** The signer is tested against AWS's published Signature Version 4 examples for S3. The driver's tests keep
   the in-memory S3, now answering `fetch` and checking each request's signature with the signer's own maths. The
   real-server test (`SHADE_TEST_S3_ENDPOINT`, against RustFS) stays and makes its bucket with a signed `PUT` instead
   of the SDK's `CreateBucketCommand`. Before merging, the driver is also run once against AWS S3 and Cloudflare R2.
6. **The dependency goes.** `@aws-sdk/client-s3` is removed from `shade/package.json`, and the import on the first call
   goes with it.

## Rejected alternatives
- **Keeping the SDK** ([0005](0005-collections-fields-languages-and-media.md)): it works, and a developer taking an
  instance over knows it. But 26 packages run with the API's rights on every instance for four requests whose signing
  is a published algorithm.
- **`aws4fetch`** (signing only): it would remove most of the packages, but it is still a dependency outside our control
  for about a hundred lines that are easy to test against published examples.
- **The MinIO client (`minio`)**: built for any S3-compatible service, but it is a large dependency of its own.
- **Bun's built-in S3 client**: SHADE runs on Node.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| A signing mistake that lets a request through for the wrong key or bucket | The signature covers the method, path, query, host and content hash; the in-memory S3 checks each one | to be built |
| The secret key appearing in an error or log | Errors are built only from action, key, status and S3's code; the secret is used only to derive the signing key | to be built (extends "refuses unsafe keys and reports S3 errors without credentials") |
| Keys escaping the prefix | Unchanged: `checkKey` refuses absolute paths, backslashes, empty, `.` and `..` segments | `shade/test/features/media/server/files/s3.test.ts` |
| A slow or hanging S3 service holding requests | A 30-second timeout per attempt and at most three attempts | to be built |

## Consequences
- 26 fewer packages and about 8 MB less on every instance, including those that store media locally; fewer entries in
  the dependency audit.
- SHADE maintains roughly 150 lines of signing and request code and its tests. A change to Signature Version 4 or to how
  a provider reads it is ours to follow; both have been stable for years.
- A developer taking over an instance reads our own code for S3 instead of the SDK they may know; the file says which
  specification it follows.
- Backups ([0035](0035-backups-with-a-tested-restore.md)) use the same client. A single PUT takes at most 5 GB, so a
  larger backup needs multipart upload (create, upload parts, complete, abort), which this client would also have to
  provide.
- About a day of work with tests, plus the runs against AWS and R2.

## Answered (11 November 2026)
- Accepted: the SDK goes, for 26 fewer packages.
- Multipart upload is built into the client together with backups ([0035](0035-backups-with-a-tested-restore.md)),
  so a streamed dump goes to S3 without a temporary file or a 5 GB cap.
- A scripted check against AWS S3 and Cloudflare R2, beside the RustFS one, run by hand with Dimitri's keys before
  merging and after changes to the client.

## As built (11 November 2026)
- `files/s3-signing.ts` (`signS3Request`, `uriEncode`) and `files/s3.ts` (`createS3Files`, its options as before plus an
  injected `fetch` for tests). The signer matches AWS's published Signature Version 4 example for S3 (GET Object with a
  range) to the byte; the driver's tests check every request's signature with the signer's own maths, the retries (503
  and 429 tried again, a 403 never) and the addresses (path-style, virtual-hosted, AWS by region).
- `pnpm s3:check` (`scripts/s3-check.ts`): put, read, check and delete one object under `shade-s3-check/`, and a refused
  signature, with the `STORAGE_S3_*` settings. **Not yet run against AWS S3, Cloudflare R2 or RustFS**: no keys or
  server on the machine that built it; Dimitri runs it (answer 3). No instance stores its media in S3 yet.
- `@aws-sdk/client-s3` is gone from `shade/package.json` and the lockfile. Multipart upload came with backups (0035), see below.

## As built, multipart upload (11 November 2026, with backups step 1)
- `files/s3-objects.ts` (`createS3Objects`, `S3Objects`), on the same signed requests as the media driver (`createS3Requester` in `s3.ts`, which the
  driver now uses too, unchanged in what it does):
  - `put(key, stream, { contentType?, signal? })` takes any `AsyncIterable<Uint8Array>` (a Node stream, a web stream, a generator). A stream that fits one
    part (`partSize`, 16 MiB by default, at least S3's 5 MiB) is one PUT; a longer one is a multipart upload: initiate (`POST ?uploads`), one `PUT
    ?partNumber&uploadId` per part, complete (`POST ?uploadId` with the parts and their ETags; an `<Error>` in a 200 answer counts as failed). Parts go one
    after the other, so memory holds at most two parts (the one on its way, the next being read); at most 10,000 parts, 160 GB with the default.
  - Each request is tried three times as before (a 5xx, a 429 or a network error), and a part is sent again from the buffer it is held in. A part that
    fails for good, a stream that throws (a dump that failed) or an aborted `signal` (a lost lease, a stopping worker) aborts the upload
    (`DELETE ?uploadId`), so no parts are left to be paid for; the error thrown is the original one.
  - `list(prefix)` pages through ListObjectsV2 (`list-type=2`, continuation tokens; keys, sizes and times read with patterns, XML entities decoded);
    `get` and `delete` are the driver's. Backups need `list` for retention: the point in "Revisit when" about listing is met in this small way.
- Tests in `shade/test/features/media/server/files/s3.test.ts`: the signature-checking fake S3 now answers multipart (it refuses parts under 5 MiB, wrong ETags
  and a complete that does not list every part, and can fail chosen parts) and listing in pages: one PUT for a short stream and an empty one; three parts completed
  into the same bytes; a part retried; a part failing three times, a broken stream and an aborted signal each aborting the upload and storing nothing; a part size
  under 5 MiB refused; listing across pages with a prefix and a key with `&`.
- `getStream(key)` reads an object as a stream, for what is too large to hold (a backup part being restored or checked); a request may set its own time limit (`timeoutMs`): a part
  of an upload gets 5 minutes and a stream being read 6 hours, where every other request keeps its 30 seconds (decision 0035, step 2).
- `pnpm s3:check` has a multipart step (11 MiB streamed as three parts, listed, read back and its hash compared, deleted). **Still not run against AWS S3,
  Cloudflare R2 or RustFS** (answer 3): for Dimitri, with the keys, before merging.

## Revisit when
- SHADE needs much more of S3 (presigned uploads from the browser, listing, lifecycle rules, object versioning): then
  the SDK may be worth its weight again.
- A provider S3 is stored with refuses our requests in a way the SDK handles.
