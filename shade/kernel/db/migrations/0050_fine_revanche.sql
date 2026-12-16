-- `module_packages.signer`: the signer a package was installed under ("official" for a release key of the
-- image, the operator key's name, or "approved"), so the screens' label stays true after a key is added or
-- removed (decision 0019 point 6.1, batch RS6a, 16 December 2026).
ALTER TABLE "module_packages" ADD COLUMN "signer" text;