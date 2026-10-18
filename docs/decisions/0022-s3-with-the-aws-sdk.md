# 0022 — S3 storage with the official AWS SDK

**Status: Accepted**

## Context
Clients who don't want media on the server's volume need an S3-compatible bucket: AWS, Scaleway, Hetzner,
Cloudflare R2 or MinIO. Every request to S3 must be signed (Signature Version 4). There were three options:
- our own signer (about 80 lines with node:crypto);
- `aws4fetch` (one small file, signing only);
- `@aws-sdk/client-s3` (the official SDK).

Dimitri chose the SDK in October 2026: it is the one AWS maintains and Cloudflare recommends for R2, and any
developer who takes over an instance knows it.

## Decision
- **`@aws-sdk/client-s3`** behind the existing `StorageDriver` (`shade/features/media/server/storage/s3.ts`).
  - It uses four commands: PutObject, GetObject, DeleteObject and HeadObject.
  - Nothing outside the driver knows which S3 client it is.
- **Checksums only where S3 requires them** (`requestChecksumCalculation`/`responseChecksumValidation:
  'WHEN_REQUIRED'`). The SDK's default CRC32 headers are refused by some S3-compatible services.
- **Errors** name the action, the key, the HTTP status and S3's error code, never the credentials. Each call
  times out after 30 seconds; the SDK retries at most three times.
- **Tests**:
  - Unit tests answer the SDK's HTTP requests with an in-memory S3.
  - A real-server test runs when `SHADE_TEST_S3_ENDPOINT` (with `SHADE_TEST_S3_ACCESS_KEY_ID` and
    `SHADE_TEST_S3_SECRET_ACCESS_KEY`) is set. It creates its own bucket.
  - It was run against RustFS (`rustfs/rustfs`, Apache 2.0), because MinIO no longer publishes a public image.
  - CI runs only the unit tests: no extra image pull per run.

## Consequences
- The admin image carries the SDK (a few MB of `@aws-sdk/*` and `@smithy/*` packages), even for clients
  who store media locally.
- A provider that needs something special (another region name, path-style addressing) is configured
  through `STORAGE_S3_*`, not code.
