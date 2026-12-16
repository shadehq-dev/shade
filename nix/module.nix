# services.shade.instances.<name> (decision 0005 point 6): one SHADE instance per name, as the deployment template
# (deploy/compose.yml) runs one: the roles as systemd services, its own system user, state folder, Postgres database and
# Redis server (Valkey), its secrets read from files at start and never written into the Nix store.
self:
{ config, lib, pkgs, ... }:
let
  inherit (lib) mkOption types;

  instances = config.services.shade.instances;

  # Set by the module for every instance, never through `settings`.
  managed = [
    "SHADE_API_ROLE" "PORT" "HOST" "DATABASE_URL" "DATABASE_OWNER_URL" "DATABASE_BACKUP_URL" "REDIS_URL"
    "MIGRATE_ON_START" "SHADE_API_URL" "SHADE_ADMIN_URL" "STORAGE_LOCAL_ROOT" "MODULE_PACKAGES_DIR"
  ];
  # A setting whose name says it holds a secret belongs in `environmentFile`: `settings` end up in the Nix store,
  # which every user of the host can read.
  isSecret = name: builtins.match ".*(SECRET|PASSWORD|TOKEN|PRIVATE).*|.*(_KEY|_DSN|_HEADERS|DATABASE_URL|REDIS_URL)" name != null;

  # A file read at start, named by its absolute path as a string: a Nix path (`./secret.env`) would be copied into the
  # store, and so would anything under it.
  secretFile = types.addCheck (types.strMatching "/.+") (path: !(lib.hasPrefix "${builtins.storeDir}/" path)) // {
    description = "absolute path outside the Nix store, as a string";
  };

  originOf = url: builtins.head (builtins.match "(https?://[^/]+).*" url);

  instanceModule = { name, config, ... }: {
    options = {
      package = mkOption {
        type = types.package;
        default = self.packages.${pkgs.stdenv.hostPlatform.system}.shade;
        defaultText = lib.literalExpression "shade.packages.\${system}.shade";
        description = "The SHADE release this instance runs.";
      };
      roles = mkOption {
        type = types.nonEmptyListOf (types.enum [ "admin" "public" "worker" "all" ]);
        default = [ "admin" "public" "worker" ];
        description = ''
          The container roles, one systemd service each (`shade-<name>-<role>`), or `[ "all" ]` for the small profile.
          The admin (or `all`) applies the migrations at start; the others wait for them.
        '';
      };
      host = mkOption {
        type = types.str;
        default = "127.0.0.1";
        description = "The address the services listen on. Behind a proxy on the same host, the loopback address.";
      };
      ports = {
        admin = mkOption { type = types.port; default = 4000; description = "The admin's port (and the `all` service's)."; };
        public = mkOption { type = types.port; default = 4001; description = "The public role's port."; };
        worker = mkOption { type = types.port; default = 4002; description = "The worker's port (it answers /health only)."; };
      };
      apiUrl = mkOption {
        type = types.strMatching "https?://[^/]+/?";
        example = "https://api.example.org";
        description = "SHADE_API_URL: the instance's address.";
      };
      adminUrl = mkOption {
        type = types.nullOr (types.strMatching "https?://[^/]+/?");
        default = null;
        description = "SHADE_ADMIN_URL: an address of its own for the admin, if it has one.";
      };
      flavour = mkOption {
        type = types.enum [ "" "website" "shop" "bookings" "bare" ];
        default = "";
        description = ''
          SHADE_FLAVOUR: the first run's flavour, chosen without the screen at the owner's first sign-in (batch RS6d).
          Empty: the first run asks.
        '';
      };
      settings = mkOption {
        type = types.attrsOf (types.oneOf [ types.str types.int types.bool ]);
        default = { };
        example = { SHADE_PACKAGE_APPROVAL = true; SHADE_BACKUP_URL = "s3://backups/example"; };
        description = ''
          Any further environment variable SHADE reads (apps/api/src/config.ts). They end up in the Nix store, so a
          secret is refused here: it goes in `environmentFile`.
        '';
      };
      environmentFile = mkOption {
        type = secretFile;
        example = "/run/secrets/shade-example.env";
        description = ''
          A file of `NAME=value` lines read at start: APP_SECRET and any other secret (SHADE_BACKUP_KEY, the backup
          bucket's and OIDC providers' secrets). Kept outside the Nix store, readable by root only.
        '';
      };
      database = {
        ownerPasswordFile = mkOption {
          type = secretFile;
          example = "/run/secrets/shade-example-db-owner";
          description = ''
            A file holding the password of the database's owner (`shade-<name>-owner`, decision 0007 point 9), letters
            and digits only (`openssl rand -hex 32`): only the admin (or `all`) service and the console get it, for the
            migrations and the restore. SHADE itself runs as `shade-<name>`, over the socket, with no password.
          '';
        };
        backupPasswordFile = mkOption {
          type = secretFile;
          example = "/run/secrets/shade-example-db-backup";
          description = ''
            A file holding the password of the backup role (`shade-<name>-backup`: reads every row, writes none),
            letters and digits only: only the worker (or `all`) service gets it, for `pg_dump` and the backup's snapshot.
          '';
        };
      };
      redis = {
        port = mkOption { type = types.port; default = 6379; description = "The port of the instance's own Redis server, on the loopback address."; };
        passwordFile = mkOption {
          type = secretFile;
          example = "/run/secrets/shade-example-redis";
          description = ''
            A file holding the Redis server's password, letters and digits only (`openssl rand -hex 32`): it goes into
            REDIS_URL as it is.
          '';
        };
      };
      memoryMax = mkOption {
        type = types.str;
        default = "512M";
        description = "The memory limit of each service (systemd's MemoryMax), as the deployment template's containers have.";
      };
      proxy = mkOption {
        type = types.nullOr (types.enum [ "caddy" ]);
        default = null;
        description = ''
          A Caddy server in front, routed as the deployment template is: `/api/v1/account` to the public role, the rest
          to the admin. Without it, route the ports yourself.
        '';
      };
    };
  };

  # Everything one instance adds to the system.
  instanceConfig = name: cfg:
    let
      user = "shade-${name}";
      stateDir = "/var/lib/shade/${name}";
      redisName = "shade-${name}";
      portOf = role: if role == "all" then cfg.ports.admin else cfg.ports.${role};
      environment = lib.mapAttrs (_: toString) cfg.settings // {
        NODE_ENV = "production";
        NODE_OPTIONS = "--max-old-space-size=192";
        HOST = cfg.host;
        SHADE_API_URL = cfg.apiUrl;
        SHADE_ADMIN_URL = if cfg.adminUrl == null then "" else cfg.adminUrl;
        SHADE_FLAVOUR = cfg.flavour;
        # Its own database over the local socket, as its own system user (peer authentication): no password. This role
        # owns nothing (decision 0007 point 9); the owner and the backup role connect over the loopback address with
        # their passwords (withDatabaseRoles).
        DATABASE_URL = "postgres://${user}@localhost/${user}?host=/run/postgresql";
        STORAGE_LOCAL_ROOT = "${stateDir}/uploads";
      };
      # REDIS_URL carries the Redis password: built at start from the file systemd hands the service.
      withRedis = pkgs.writeShellScript "shade-${name}-with-redis" ''
        password=$(< "$CREDENTIALS_DIRECTORY/redis-password")
        export REDIS_URL="redis://:$password@127.0.0.1:${toString cfg.redis.port}"
        exec "$@"
      '';
      owner = "${user}-owner";
      backup = "${user}-backup";
      # DATABASE_OWNER_URL and DATABASE_BACKUP_URL carry passwords: built at start from the files systemd hands the
      # service, each only where it is loaded (the owner's in the admin and the console, the backup role's in the worker).
      withDatabaseRoles = pkgs.writeShellScript "shade-${name}-with-database-roles" ''
        if [ -r "$CREDENTIALS_DIRECTORY/db-owner-password" ]; then
          password=$(< "$CREDENTIALS_DIRECTORY/db-owner-password")
          export DATABASE_OWNER_URL="postgres://${owner}:$password@localhost:5432/${user}"
        fi
        if [ -r "$CREDENTIALS_DIRECTORY/db-backup-password" ]; then
          password=$(< "$CREDENTIALS_DIRECTORY/db-backup-password")
          export DATABASE_BACKUP_URL="postgres://${backup}:$password@localhost:5432/${user}"
        fi
        exec "$@"
      '';
      credentialsOf = role: [ "redis-password:${cfg.redis.passwordFile}" ]
        ++ lib.optional (role == "admin" || role == "all" || role == "console") "db-owner-password:${cfg.database.ownerPasswordFile}"
        ++ lib.optional (role == "worker" || role == "all") "db-backup-password:${cfg.database.backupPasswordFile}";
      # The three roles and the database, made once as Postgres's superuser (decision 0007 point 9), as the deployment
      # template's init script does (databaseRolesSql in shade/kernel/db/roles.ts), the running role without a password
      # (peer authentication). Every start sets the owner's and the backup role's passwords from their files again. A
      # database made before the roles (owned by the running role) is refused: set it up again.
      databaseSetup = pkgs.writeShellScript "shade-${name}-database" ''
        set -eu
        psql() { ${config.services.postgresql.package}/bin/psql -v ON_ERROR_STOP=1 --no-psqlrc --dbname postgres "$@"; }
        owner_password=$(< "$CREDENTIALS_DIRECTORY/db-owner-password")
        backup_password=$(< "$CREDENTIALS_DIRECTORY/db-backup-password")
        if [ -z "$(psql -tAc "SELECT 1 FROM pg_database WHERE datname = '${user}'")" ]; then
          psql -v owner_password="$owner_password" -v backup_password="$backup_password" <<'SQL'
        CREATE ROLE "${owner}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'owner_password';
        CREATE ROLE "${user}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
        CREATE ROLE "${backup}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS PASSWORD :'backup_password';
        ALTER ROLE "${backup}" SET default_transaction_read_only = on;
        CREATE DATABASE "${user}" OWNER "${owner}";
        \connect "${user}"
        ALTER DEFAULT PRIVILEGES FOR ROLE "${owner}" GRANT USAGE ON SCHEMAS TO "${user}", "${backup}";
        ALTER DEFAULT PRIVILEGES FOR ROLE "${owner}" GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "${user}";
        ALTER DEFAULT PRIVILEGES FOR ROLE "${owner}" GRANT USAGE, SELECT ON SEQUENCES TO "${user}";
        ALTER DEFAULT PRIVILEGES FOR ROLE "${owner}" GRANT SELECT ON TABLES TO "${backup}";
        ALTER DEFAULT PRIVILEGES FOR ROLE "${owner}" GRANT SELECT ON SEQUENCES TO "${backup}";
        SQL
        elif [ "$(psql -tAc "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = '${user}'")" != "${owner}" ]; then
          echo "The database ${user} was made before SHADE's three database roles: set it up again (docs: Self-hosting, \"The database's roles\")." >&2
          exit 1
        fi
        psql -v owner_password="$owner_password" -v backup_password="$backup_password" <<'SQL'
        ALTER ROLE "${owner}" PASSWORD :'owner_password';
        ALTER ROLE "${backup}" PASSWORD :'backup_password';
        SQL
      '';
      hardening = {
        User = user;
        Group = user;
        StateDirectory = "shade/${name}";
        StateDirectoryMode = "0750";
        WorkingDirectory = stateDir;
        UMask = "027";
        EnvironmentFile = cfg.environmentFile;
        ProtectSystem = "strict";
        ProtectHome = true;
        PrivateTmp = true;
        PrivateDevices = true;
        NoNewPrivileges = true;
        CapabilityBoundingSet = "";
        AmbientCapabilities = "";
        ProtectKernelTunables = true;
        ProtectKernelModules = true;
        ProtectKernelLogs = true;
        ProtectControlGroups = true;
        ProtectClock = true;
        ProtectHostname = true;
        ProtectProc = "invisible";
        RestrictNamespaces = true;
        RestrictRealtime = true;
        RestrictSUIDSGID = true;
        LockPersonality = true;
        RemoveIPC = true;
        SystemCallArchitectures = "native";
        RestrictAddressFamilies = [ "AF_INET" "AF_INET6" "AF_UNIX" ];
        # Never MemoryDenyWriteExecute: V8, in Node and in workerd, writes the code it runs.
        MemoryDenyWriteExecute = false;
        MemoryMax = cfg.memoryMax;
        TasksMax = 256;
      };
      roleService = role: {
        name = "shade-${name}-${role}";
        value = {
          description = "SHADE ${name}: the ${role} role";
          wantedBy = [ "multi-user.target" ];
          after = [ "network.target" "postgresql.service" "postgresql-setup.service" "shade-${name}-database.service" "redis-${redisName}.service" ]
            ++ lib.optional (role != "admin" && role != "all" && lib.elem "admin" cfg.roles) "shade-${name}-admin.service";
          requires = [ "postgresql.service" "shade-${name}-database.service" "redis-${redisName}.service" ];
          environment = environment // {
            SHADE_API_ROLE = role;
            PORT = toString (portOf role);
            # The admin alone migrates (decision 0004 point 6); the others wait for its migrations.
            MIGRATE_ON_START = if role == "admin" || role == "all" then "true" else "false";
            # Emptied at every start: each role its own (deploy/compose.yml).
            MODULE_PACKAGES_DIR = "${stateDir}/packages/${role}";
          };
          serviceConfig = hardening // {
            LoadCredential = credentialsOf role;
            ExecStart = "${withRedis} ${withDatabaseRoles} ${lib.getExe cfg.package}";
            Restart = "always";
            RestartSec = 5;
            # A stopping service turns /health to 503, keeps serving for SHADE_DRAIN_DELAY_MS (3 seconds) and finishes
            # within SHADE_STOP_GRACE_MS (30 seconds, 120 on the roles that take uploads; decision 0004 point 13): a
            # little over both, as the template's stop grace.
            KillSignal = "SIGTERM";
            TimeoutStopSec = if role == "admin" || role == "all" then 130 else 40;
          };
        };
      };
      # `shade-<name> <command>`: a console command as the instance's user, with its settings and secrets.
      console = pkgs.writeShellScriptBin "shade-${name}" ''
        if [ -t 0 ] && [ -t 1 ]; then io=--pty; else io=--pipe; fi
        exec ${config.systemd.package}/bin/systemd-run --quiet --wait --collect --service-type=exec $io \
          --unit="shade-${name}-console-$$" \
          ${lib.concatMapStringsSep " " (property: "--property=${lib.escapeShellArg property}") ([
            "User=${user}" "Group=${user}" "WorkingDirectory=${stateDir}" "EnvironmentFile=${cfg.environmentFile}"
            "ProtectSystem=strict" "ReadWritePaths=${stateDir}" "PrivateTmp=true" "NoNewPrivileges=true" "CapabilityBoundingSet="
          ] ++ map (credential: "LoadCredential=${credential}") (credentialsOf "console"))} \
          ${lib.concatStringsSep " " (lib.mapAttrsToList (key: value: "--setenv=${lib.escapeShellArg "${key}=${value}"}") environment)} \
          ${withRedis} ${withDatabaseRoles} ${cfg.package}/bin/shade-console "$@"
      '';
    in
    {
      users.users.${user} = { isSystemUser = true; group = user; home = stateDir; };
      users.groups.${user} = { };

      services.postgresql.enable = true;

      # Work in flight only (decision 0007): a password, `noeviction` and no persistence, as in the template.
      services.redis.servers.${redisName} = {
        enable = true;
        bind = "127.0.0.1";
        port = cfg.redis.port;
        requirePassFile = cfg.redis.passwordFile;
        save = [ ];
        appendOnly = false;
        settings = { maxmemory = "64mb"; maxmemory-policy = "noeviction"; };
      };

      systemd.services = lib.listToAttrs (map roleService cfg.roles) // {
        "shade-${name}-database" = {
          description = "SHADE ${name}: the database and its roles";
          after = [ "postgresql.service" "postgresql-setup.service" ];
          requires = [ "postgresql.service" ];
          serviceConfig = {
            Type = "oneshot";
            RemainAfterExit = true;
            User = "postgres";
            Group = "postgres";
            LoadCredential = [
              "db-owner-password:${cfg.database.ownerPasswordFile}"
              "db-backup-password:${cfg.database.backupPasswordFile}"
            ];
            ExecStart = databaseSetup;
          };
        };
      };
      systemd.tmpfiles.rules = map (role: "d ${stateDir}/packages/${role} 0750 ${user} ${user} -") cfg.roles
        ++ [ "d ${stateDir}/uploads 0750 ${user} ${user} -" ];

      environment.systemPackages = [ console ];

      services.caddy = lib.mkIf (cfg.proxy == "caddy") {
        enable = true;
        virtualHosts = {
          ${originOf cfg.apiUrl}.extraConfig =
            if lib.elem "all" cfg.roles then "reverse_proxy ${cfg.host}:${toString cfg.ports.admin}"
            else ''
              handle /api/v1/account* {
                reverse_proxy ${cfg.host}:${toString cfg.ports.public}
              }
              handle {
                reverse_proxy ${cfg.host}:${toString cfg.ports.admin}
              }
            '';
        } // lib.optionalAttrs (cfg.adminUrl != null && originOf cfg.adminUrl != originOf cfg.apiUrl) {
          ${originOf cfg.adminUrl}.extraConfig = "reverse_proxy ${cfg.host}:${toString cfg.ports.admin}";
        };
      };

      assertions = [
        {
          assertion = !(lib.elem "all" cfg.roles) || cfg.roles == [ "all" ];
          message = "services.shade.instances.${name}.roles: \"all\" runs every role in one service; it stands alone.";
        }
        {
          assertion = lib.elem "admin" cfg.roles || lib.elem "all" cfg.roles;
          message = "services.shade.instances.${name}.roles: an instance needs the admin role (or \"all\"): it applies the migrations.";
        }
        {
          assertion = lib.elem "worker" cfg.roles || lib.elem "all" cfg.roles;
          message = "services.shade.instances.${name}.roles: every instance has a worker (decision 0004 point 3); without one no schedule runs.";
        }
      ] ++ map (key: {
        assertion = !(lib.elem key managed);
        message = "services.shade.instances.${name}.settings.${key}: set by the module (use its own option, if it has one).";
      }) (lib.attrNames cfg.settings) ++ map (key: {
        assertion = !(isSecret key);
        message = "services.shade.instances.${name}.settings.${key}: a secret, which would end up in the world-readable Nix store; put it in environmentFile.";
      }) (lib.filter (key: !(lib.elem key managed)) (lib.attrNames cfg.settings));
    };

  ports = lib.concatLists (lib.mapAttrsToList (name: cfg:
    map (role: { inherit name; port = if role == "all" then cfg.ports.admin else cfg.ports.${role}; }) cfg.roles
    ++ [ { inherit name; port = cfg.redis.port; } ]) instances);
in
{
  options.services.shade.instances = mkOption {
    type = types.attrsOf (types.submodule instanceModule);
    default = { };
    description = "SHADE instances on this host, one per business; each has its own database, Redis, user and state folder.";
  };

  # Each option the instances set, named here: the module system must know which options a module sets before it
  # reads the instances (one merge over the instances would be infinite recursion).
  config = let
    parts = lib.mapAttrsToList instanceConfig instances;
    merged = path: lib.mkMerge (map (lib.getAttrFromPath path) parts);
  in lib.mkIf (instances != { }) {
    users.users = merged [ "users" "users" ];
    users.groups = merged [ "users" "groups" ];
    # Postgres 18, as in the deployment template. Above nixpkgs' own default (chosen by stateVersion), below a
    # version the host sets itself.
    services.postgresql = lib.mkMerge [
      (merged [ "services" "postgresql" ])
      { package = lib.mkOverride 900 pkgs.postgresql_18; }
    ];
    # Valkey, as in the deployment template; nixpkgs sets it for every Redis server on the host.
    services.redis.package = lib.mkDefault pkgs.valkey;
    services.redis.servers = merged [ "services" "redis" "servers" ];
    services.caddy = merged [ "services" "caddy" ];
    systemd.services = merged [ "systemd" "services" ];
    systemd.tmpfiles.rules = merged [ "systemd" "tmpfiles" "rules" ];
    environment.systemPackages = merged [ "environment" "systemPackages" ];
    assertions = lib.concatMap (part: part.assertions) parts ++ [
      {
        assertion = lib.length ports == lib.length (lib.unique (map (entry: entry.port) ports));
        message = "services.shade.instances: two services share a port (each instance needs its own ports and redis.port): "
          + lib.concatMapStringsSep ", " (entry: "${entry.name}:${toString entry.port}") ports;
      }
    ];
  };
}
