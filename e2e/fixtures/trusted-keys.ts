/*
 * The public keys the e2e fixtures are signed with: `greeter-signed.shade-module.json` (decision 0011) and the
 * `dev-probe-*.shade-module.json` packages (decisions 0011, 0009), all made again with new keys on 4 November 2026 with
 * their capabilities declarations (the refinement review); the packages again on 15 November 2026, with the probe's
 * consent exemption (decision 0002, batch B3a); the greeter again on 17 November 2026, as sandbox format version 2
 * (batch K2); the server packages again on 4 December 2026, as `.shade-module.json` with `module.mjs`. Their private
 * keys are not kept: to re-sign, make a new pair
 * (`shade-module keys`; for the packages, fixtures/make-packages.ts does it) and put its public key here.
 * The server packages again on 22 December 2026, as format 3 `{manifest, files}` transports (the follow-up to
 * #670, which changed the readers and the make-* scripts but not the tracked files).
 */
export const UPLOAD_TEST_KEY = 'shade-tests=Qefmrz5wtFVM6QqV1BGiREmvp6X/E974mNPY7Zq8tN8='
export const PACKAGE_TEST_KEY = 'shade-tests-packages=NONiqcZ8VQizWoY8Fs9vpycBZXHRINUxIlGjlaj5tko='
/** The key of the packages of modules that build on other modules (decision 0012; fixtures/make-requires-packages.ts). */
export const REQUIRES_TEST_KEY = 'shade-tests-requires=1LQkGnn3JXshUF0WQUVSPF7EWwIoZ7TGiHwqjUQB0QU='
/**
 * The test release key's public half, id `main` (decision 0019 point 6.1, batch RS6a; the fixture is
 * fixtures/official-probe-0.0.1.shade-module.json, made by fixtures/make-release-package.ts). Never in the
 * production `release-keys.json`: e2e/server.ts writes it into the browser tests' built API only.
 */
export const RELEASE_TEST_PUBLIC_KEY = 'TBLmkOCDBmr/vcVTJWmwsqfZpUif/9K1cRomtbJwbaY='
