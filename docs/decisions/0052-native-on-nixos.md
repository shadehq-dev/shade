# 0052 — Native on NixOS: a flake beside the image, experimental in 0.1

**Status: Accepted** (15 November 2026). Not built yet: points 1 to 8 are to be built. It would amend
[0002](0002-an-instance-anywhere-docker-runs.md) points 1 and 5 (an instance is one SHADE release, from the image or
from the flake) and [0020](0020-releases-licence-and-names.md) point 1 (a release also builds the flake). The image
stays the reference way to run SHADE.

## Context
An instance is SHADE's one image, Postgres and Redis (0002 point 1). NixOS runs that image
today: `deploy/compose.yml` under Docker, or the same three containers declared with `virtualisation.oci-containers`.
Neither is native: the instance is a black box to the system's configuration, its files live in a Docker volume, and
an operator who runs everything else from one NixOS configuration has to run SHADE apart.

Reasons to do more than that:
- **The Dutch government is moving to NixOS on its workplaces.** DAWO (Digitaal Autonome Werkomgeving Overheid) is a
  government work environment built on NixOS, mandated by the ICBR in July 2026, carried out by SSC-ICT, DICTU and
  DUO-ICT with the Ministry of the Interior (BZK), with pilots at eight municipalities through VNG and a first stable
  release planned for 2027 (It's FOSS and Tweakers, September 2026). DAWO is a desktop programme, not a hosting
  standard: municipal hosting follows Haven (Kubernetes), which the image already covers. But the government's IT
  teams are building Nix knowledge, and their code is on `code.overheid.nl` and Codeberg.
- **Nix fits how SHADE is run.** One instance is one exact set of versions (0002 point 5), every client runs the same
  release, and handover needs anyone to rebuild exactly what runs. A Nix build is a function of its inputs, and a
  NixOS system is one declared configuration with generations to switch between.
- Nix started at Utrecht University (Eelco Dolstra, 2006), which suits SHADE's Dutch and European market (0018).

What the image assumes today (read in the code on 15 November 2026): one writable folder, `/app/data` (uploads,
plugin packages, backups); port 4000; `node server.mjs` as `USER node`; the Postgres client of the server's major
version (18) for backups and restore (`bootstrap/backups.ts`, `console/restore.ts`); `sharp` and `workerd` as native
npm packages beside the bundle, `workerd` started by `require('workerd')` and `spawn` (`sandbox/host.ts`), on glibc
(the reason the image is Debian, not Alpine). Everything else comes from the environment (`apps/api/src/config.ts`).

## Decision
1. **A second way to run one SHADE release.** An instance is one SHADE release plus Postgres plus Redis: from the image
   wherever the image runs, or natively on NixOS from the flake. Both run the same code at the same version: the same
   API bundle, admin files, migrations and console commands, the same container roles (here: systemd services), the
   same environment variables. One instance per client, never a shared database or process, as in 0002 point 1.
2. **The flake lives in `shade`.** A `flake.nix` at the repository's root, released with every version
   (`github:shadehq-dev/shade/v0.1.0`), gives:
   - `packages.<system>.shade` for `x86_64-linux` and `aarch64-linux`;
   - `nixosModules.shade`, the module of point 4;
   - `checks.<system>.nixos`, the VM test of point 6.

   Not in nixpkgs for now (point 9).
3. **The package is built from the same workspace as the image.**
   - The pnpm dependencies are one fixed-output download pinned by its hash (`pnpm.fetchDeps`); the build itself has
     no network. The hash changes with `pnpm-lock.yaml`, and the release script refuses a stale one.
   - Node is nixpkgs' Node of the image's major version (26).
   - `workerd` is the npm binary of exactly the version SHADE pins, patched to the Nix store's glibc
     (`autoPatchelfHook`), so the sandbox for untrusted plugins (0007) runs the same version as in the image. `sharp`
     is handled the same way.
   - The Postgres client is nixpkgs' `postgresql_18` (the server's major version, as the image's build argument).
   - The output holds `server.mjs`, `console/`, `admin/` and the two native packages, as `/app` does in the image.
4. **The module: `services.shade.instances.<name>`.** Several instances may share one NixOS host, as several share a
   server today (0002 point 17), each with:
   - `roles`: `admin`, `public` and `worker` as systemd services (`shade-<name>-admin`…), or `[ "all" ]` for the small
     profile (0002 point 3); `admin` alone migrates, as `MIGRATE_ON_START` does;
   - its own system user, its own state folder `/var/lib/shade/<name>` in place of `/app/data`, its own Postgres
     database (`services.postgresql`) and its own Redis server (`services.redis.servers.<name>`, Valkey as package);
   - `apiUrl`, `adminUrl` and `settings` (any further environment variable, as in `config.ts`);
   - `environmentFile` for secrets (the database and Redis passwords, Better Auth's secret, the vault key), read at
     start, never written into the Nix store, which every user of the host can read;
   - an optional proxy (`proxy = "caddy"`) with the template's routing (`/api/v1/content` to `public`, the rest to
     `admin`); without it the operator routes the ports themselves;
   - systemd hardening on every service: `ProtectSystem=strict` with only the state folder writable, `PrivateTmp`,
     `NoNewPrivileges`, no capabilities, memory limits from the small-server budget (0002 point 11); never
     `MemoryDenyWriteExecute`, which V8 (Node and `workerd`) cannot run under;
   - readiness and graceful shutdown as in 0002 point 15: `/health` answers the same, `SIGTERM` drains the same.
5. **Upgrades and rolling back.** A NixOS generation rolls the code back, never the data. SHADE already allows one step:
   releases only add tables and columns and remove them a release later, so the previous release runs on the new
   database (0002 point 6). Before the module's `admin` service migrates, the backup through the upgrade port is taken
   ([batch B1](0049-what-belongs-in-core.md)), so a rollback further than one release is a restore. The upgrade plan
   of batch B2 tells the operator, before switching, which migrations will run.
6. **Experimental in 0.1**, as the parts marked by batch Q4: documented and tested, but it may change in a minor
   version. Its test is a NixOS VM test: boot one instance with all three roles, wait for `/health`, create an admin
   and a token with the console, write and publish an entry, read it through the content API on `public`, and run an
   untrusted fixture plugin in the sandbox. The release script builds the package and runs the test where Nix is
   available (Linux or WSL2) and says when it skipped it; it is not a release gate while experimental.
7. **Nothing in core knows about Nix.** The module sets environment variables, paths and units; no code, setting or
   check in core names NixOS, as no code names Coolify (0002 point 2). The docs get one page next to "Own server".
8. **Plugins are unchanged.** Signed server packages and sandbox packages install on a native instance as on the
   image; plugin files and kv stay where they are today (the state folder and Postgres).
9. **Later, not now:** a package in nixpkgs (once the flake has been used in production), and building the image itself
   with Nix (`dockerTools`) so both come from one build (see Revisit when).

## Rejected alternatives
- **Only the image on NixOS** (compose or `oci-containers`): works today, but the instance stays outside the system's
  configuration, its files in a Docker volume and its secrets in a compose file; it is not what a Nix team expects.
- **A repository of its own (`shade-nix`)**: a second release line that would drift from SHADE's versions and its
  lockfile.
- **nixpkgs' `workerd`**: its version follows nixpkgs, not SHADE's pin, so the sandbox would differ from the image's.
- **No sandbox on native instances**: two feature sets for one release, and untrusted plugins would need the image.
- **Fully supported from 0.1**: a release would wait on a second install path before anyone runs it; experimental
  first, as for the other new parts.
- **Building the image with Nix now**: it would replace the reference image's build at the same time as adding the
  native path; one change at a time.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Secrets end up in the world-readable Nix store | Secrets only through `environmentFile`; the module takes no secret as a string option | (to be built) a module check that refuses secret settings |
| The patched `workerd` behaves unlike the image's | The same pinned version; the VM test runs an untrusted plugin | (to be built) the VM test |
| A service gets more rights than it needs | One system user per instance, systemd hardening, only the state folder writable | (to be built) the VM test checks the units' settings |
| A stale dependency hash ships old packages | The fixed-output hash is checked against `pnpm-lock.yaml` by the release script | (to be built) a release script check |
| A rollback runs old code on a migrated database | Removals come a release later (0002 point 6); a backup before every migration (B1) | `pnpm migrations:check` today; (to be built) a rollback step in the VM test |

## Consequences
- An operator on NixOS declares SHADE like any other service, with its database, Redis, proxy and secrets.
- A release also builds the flake; a change to `pnpm-lock.yaml` also updates the dependency hash.
- Checking the native path needs Linux: WSL2 with Nix on a Windows machine, while CI is off (roadmap: CI back on).
- One more docs page, marked experimental, and a line on the roadmap.

## Revisit when
- A client runs a native instance in production: make it fully supported and a release gate.
- The flake has been stable for a few releases: submit the package and the module to nixpkgs.
- Two builds (the Dockerfile and the flake) cost more than one: build the image from the flake with `dockerTools`.

## History
- 15 November 2026: proposed, with Dimitri's answers (in `shade`, experimental in 0.1, the npm `workerd` patched), from a
  reading of the code at workspace `7fa6586`.
- 15 November 2026: accepted by Dimitri.
- 18 November 2026: principles review (Dimitri): "anywhere Docker runs" dropped with 0002 point 1's rewording (the image or the flake).
