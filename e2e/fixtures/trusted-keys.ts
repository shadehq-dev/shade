/*
 * The public keys the e2e fixtures are signed with: `greeter-signed.shade-plugin.json` (decision 0007) and the
 * `dev-probe-*.shade-plugin.json` packages (decisions 0007, 0011), all made again with new keys on 4 November 2026 with
 * their capabilities declarations (the refinement review); the packages again on 15 November 2026, with the probe's
 * consent exemption (decision 0049, batch B3a); the greeter again on 17 November 2026, as sandbox format version 2
 * (batch K2). Their private keys are not kept: to re-sign, make a new pair
 * (`shade-plugin keys`; for the packages, fixtures/make-packages.ts does it) and put its public key here.
 */
export const UPLOAD_TEST_KEY = 'shade-tests=Qefmrz5wtFVM6QqV1BGiREmvp6X/E974mNPY7Zq8tN8='
export const PACKAGE_TEST_KEY = 'shade-tests-packages=MeZ4LPjRnEQisGGe3PNkq46+0qghIqI00w9iLf5/G6w='
/** The key of the packages of plugins that build on other plugins (decision 0009; fixtures/make-requires-packages.ts). */
export const REQUIRES_TEST_KEY = 'shade-tests-requires=xC7LFNXFjlfelDGiJrnTXoEY/q0nA7ysMvPuh71RC0g='
