/*
 * The public keys the e2e fixtures are signed with: `greeter-signed.shade-plugin.json` (decision 0011) and the
 * `dev-probe-*.shade-plugin.json` packages (decisions 0011, 0009), all made again with new keys on 4 November 2026 with
 * their capabilities declarations (the refinement review); the packages again on 15 November 2026, with the probe's
 * consent exemption (decision 0002, batch B3a); the greeter again on 17 November 2026, as sandbox format version 2
 * (batch K2); the dev-probe fixtures were rebuilt and re-signed for the module rename on 4 December 2026. Their private keys are not kept: to re-sign, make a new pair
 * (`shade-module keys`; for the packages, fixtures/make-packages.ts does it) and put its public key here.
 */
export const UPLOAD_TEST_KEY = 'shade-tests=Qefmrz5wtFVM6QqV1BGiREmvp6X/E974mNPY7Zq8tN8='
export const PACKAGE_TEST_KEY = 'shade-tests-packages=Bs/PBMqx7obmimI+S1lkumyKlD2L2Yb73HBk+rpUKuk='
/** The key of the packages of modules that build on other modules (decision 0012; fixtures/make-requires-packages.ts). */
export const REQUIRES_TEST_KEY = 'shade-tests-requires=xC7LFNXFjlfelDGiJrnTXoEY/q0nA7ysMvPuh71RC0g='
