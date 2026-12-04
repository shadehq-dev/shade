# What the module refuses (decision 0005's threat model: no secret in the world-readable Nix store), checked by
# evaluating configurations: no VM, so it runs wherever Nix does.
#   nix build .#checks.x86_64-linux.module
{ pkgs, self }:
let
  inherit (pkgs) lib;

  instance = extra: lib.recursiveUpdate {
    apiUrl = "https://api.example.org";
    environmentFile = "/run/secrets/example.env";
    redis.passwordFile = "/run/secrets/example-redis";
    database.ownerPasswordFile = "/run/secrets/example-db-owner";
    database.backupPasswordFile = "/run/secrets/example-db-backup";
  } extra;

  evaluate = instances: (pkgs.nixos {
    imports = [ self.nixosModules.shade ];
    services.shade.instances = instances;
    boot.loader.grub.enable = false;
    fileSystems."/" = { device = "none"; fsType = "tmpfs"; };
    system.stateVersion = lib.trivial.release;
  }).config;

  # The messages of the assertions a configuration fails.
  refusals = instances: map (each: each.message) (lib.filter (each: !each.assertion) (evaluate instances).assertions);
  refusedFor = text: instances: lib.any (lib.hasInfix text) (refusals instances);
  # A value the option's type refuses: reading it throws.
  typeRefuses = instances: name: option:
    !(builtins.tryEval (builtins.deepSeq (evaluate instances).services.shade.instances.${name}.${option} true)).success;

  cases = {
    "a plain instance passes" = refusals { example = instance { }; } == [ ];
    # The whole system, with nixpkgs' own modules: no option the module sets clashes with theirs.
    "a host with an instance evaluates" = (builtins.tryEval (evaluate { example = instance { proxy = "caddy"; }; }).system.build.toplevel.drvPath).success;
    "two plain instances on their own ports pass" = refusals {
      example = instance { };
      other = instance { ports = { admin = 4100; public = 4101; worker = 4102; }; redis.port = 6380; };
    } == [ ];
    "a public key list is not a secret" = refusals { example = instance { settings.SHADE_TRUSTED_MODULE_KEYS = "ops=abc"; }; } == [ ];
    "refuses APP_SECRET in settings" = refusedFor "a secret" { example = instance { settings.APP_SECRET = "x"; }; };
    "refuses a bucket's secret key in settings" = refusedFor "a secret" { example = instance { settings.SHADE_BACKUP_S3_SECRET_ACCESS_KEY = "x"; }; };
    "refuses the backup key in settings" = refusedFor "a secret" { example = instance { settings.SHADE_BACKUP_KEY = "x"; }; };
    "refuses a token in settings" = refusedFor "a secret" { example = instance { settings.SHADE_METRICS_TOKEN = "x"; }; };
    "refuses a database address with a password in settings" = refusedFor "a secret" { example = instance { settings.SHADE_BACKUP_REHEARSAL_DATABASE_URL = "postgres://a:b@c/d"; }; };
    "refuses what the module sets" = refusedFor "set by the module" { example = instance { settings.DATABASE_URL = "postgres://x"; }; };
    "refuses a secret file in the Nix store" = typeRefuses { example = instance { environmentFile = "${builtins.storeDir}/x-example.env"; }; } "example" "environmentFile";
    "refuses a database owner's password file in the Nix store" = typeRefuses { example = instance { database.ownerPasswordFile = "${builtins.storeDir}/x-owner"; }; } "example" "database";
    "refuses the owner's address in settings" = refusedFor "set by the module" { example = instance { settings.DATABASE_OWNER_URL = "postgres://x"; }; };
    "refuses a Redis password file in the Nix store" = typeRefuses { example = instance { redis.passwordFile = "${builtins.storeDir}/x-redis"; }; } "example" "redis";
    "refuses a relative secret file" = typeRefuses { example = instance { environmentFile = "secret.env"; }; } "example" "environmentFile";
    "refuses all beside another role" = refusedFor "stands alone" { example = instance { roles = [ "all" "admin" ]; }; };
    "refuses an instance without a worker" = refusedFor "has a worker" { example = instance { roles = [ "admin" "public" ]; }; };
    "refuses two instances on one port" = refusedFor "share a port" { example = instance { }; other = instance { }; };
  };

  failing = lib.attrNames (lib.filterAttrs (_: passed: !passed) cases);
in
if failing == [ ] then
  pkgs.runCommand "shade-module-check" { } ''
    echo ${lib.escapeShellArg (lib.concatStringsSep "\n" (lib.attrNames cases))} > $out
  ''
else
  throw "shade module check failed: ${lib.concatStringsSep "; " failing}"
