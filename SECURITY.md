# Security policy

## Reporting a vulnerability

Please report security vulnerabilities **privately**, never in a public issue, discussion or pull request.

Use GitHub's private vulnerability reporting: on this repository, open the **Security** tab and choose **Report a
vulnerability** (or go to `https://github.com/shadehq-dev/shade/security/advisories/new`). Only the maintainers see the
report. Or email RG Digital at **security@rg-digital.dev**. Dutch or English, whichever you prefer.

A running SHADE instance names its own contact at `/.well-known/security.txt` (RFC 9116, set with
`SHADE_SECURITY_CONTACT`): report a hole in a particular instance there, and a hole in SHADE itself here.

Please include:
- what is affected (the part of SHADE, the route or screen, the version or commit);
- how to reproduce it, step by step, or a proof of concept;
- what an attacker could do with it, as you see it.

We will acknowledge the report, keep you informed while we look into it, and agree with you when the details are
published. Please give us a reasonable time to fix the issue before you disclose it.

## Scope

In scope: SHADE's own code in this repository (the API, the admin app, `@shadestack/core` with the plugin SDK, and
the framework packages in `packages/`).

Out of scope:
- vulnerabilities in third-party dependencies that SHADE does not make worse (please report those upstream; tell us
  too if SHADE is affected in a way that needs a change here);
- the configuration of a particular server or deployment that runs SHADE;
- SHADE's other repositories (the documentation, the website, the plugins): report those in their own repository;
- denial of service by sheer volume, social engineering and physical attacks.

Only test against an instance you run yourself, or one whose owner has given you written permission.

## Status

SHADE is **pre-release**: it is not meant for production use yet, there are no supported releases, and fixes land on
the `main` branch. This section will list the supported versions once releases exist.

## Credit

If you wish, we credit you by name (or handle) in the advisory and the release notes for the fix. Tell us in your
report how you want to be credited, or that you prefer not to be.
