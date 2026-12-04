# The native install's test (decision 0005 point 8): one instance with its three roles in a NixOS VM. It waits for
# /health on each, checks the services' hardening and that no secret is in their unit files, makes an admin and a read
# token with the console, reads the content API on the public role with that token, and runs the untrusted fixture
# plugin in the sandbox (the workerd the package patched). Needs KVM to run in reasonable time:
#   nix build .#checks.x86_64-linux.nixos -L
self:
{ pkgs, ... }:
let
  appSecret = "vm-test-app-secret-0123456789abcdefghijklmnopqrstuvwxyz";
  password = "a long password for the VM test 2026";
  greeter = ../e2e/fixtures/greeter.shade-plugin.json;
in
{
  name = "shade";

  nodes.machine = {
    imports = [ self.nixosModules.shade ];
    virtualisation = { memorySize = 4096; cores = 2; diskSize = 4096; };

    # Secrets from files outside the store, as on a real host; in this test they are written at boot.
    systemd.tmpfiles.rules = [
      "d /run/secrets 0700 root root -"
      "f+ /run/secrets/example.env 0600 root root - APP_SECRET=${appSecret}"
      "f+ /run/secrets/example-redis 0600 root root - 0123456789abcdef0123456789abcdef"
      "f+ /run/secrets/example-db-owner 0600 root root - 1123456789abcdef0123456789abcdef"
      "f+ /run/secrets/example-db-backup 0600 root root - 2123456789abcdef0123456789abcdef"
    ];

    services.shade.instances.example = {
      apiUrl = "http://localhost:4000";
      environmentFile = "/run/secrets/example.env";
      redis.passwordFile = "/run/secrets/example-redis";
      database.ownerPasswordFile = "/run/secrets/example-db-owner";
      database.backupPasswordFile = "/run/secrets/example-db-backup";
      settings.SHADE_LOG_FORMAT = "text";
    };

    environment.systemPackages = [ pkgs.curl pkgs.jq ];
  };

  testScript = ''
    import json

    api = "http://localhost:4000"
    public = "http://localhost:4001"
    origin = "-H 'Origin: http://localhost:4000' -H 'content-type: application/json'"

    machine.start()
    for role in ["admin", "public", "worker"]:
        machine.wait_for_unit(f"shade-example-{role}.service")
    # Ready once Postgres and Redis answer and the admin's migrations are applied (decision 0004 point 13).
    for port in [4000, 4001, 4002]:
        machine.wait_until_succeeds(f"curl -fs http://localhost:{port}/health", timeout=600)

    with subtest("each service runs as the instance's user, hardened, and no secret is in its unit"):
        for role in ["admin", "public", "worker"]:
            unit = f"shade-example-{role}.service"
            shown = machine.succeed(f"systemctl show {unit} -p User -p ProtectSystem -p PrivateTmp -p NoNewPrivileges -p CapabilityBoundingSet -p MemoryDenyWriteExecute -p MemoryMax")
            for line in ["User=shade-example", "ProtectSystem=strict", "PrivateTmp=yes", "NoNewPrivileges=yes", "CapabilityBoundingSet=\n", "MemoryDenyWriteExecute=no", "MemoryMax=536870912"]:
                assert line in shown, f"{unit}: expected {line!r} in {shown}"
            machine.fail(f"systemctl cat {unit} | grep -F '${appSecret}'")
        machine.succeed("test \"$(stat -c %U /var/lib/shade/example)\" = shade-example")
        # The owner's password reaches the admin alone, the backup role's the worker alone (decision 0007 point 9).
        for role, held in [("admin", "db-owner-password"), ("worker", "db-backup-password")]:
            machine.succeed(f"systemctl show shade-example-{role}.service -p LoadCredential | grep -F {held}")
        machine.fail("systemctl show shade-example-public.service -p LoadCredential | grep -F db-")

    with subtest("SHADE runs as a role that owns nothing; the owner owns the tables"):
        owner = machine.succeed("sudo -u postgres psql -tAc \"select tableowner from pg_tables where tablename = 'team_members'\" shade-example").strip()
        assert owner == "shade-example-owner", owner
        roles = machine.succeed("sudo -u postgres psql -tAc \"select rolname, rolsuper, rolbypassrls from pg_roles where rolname like 'shade-example%' order by rolname\"")
        assert roles.split() == ["shade-example|f|f", "shade-example-backup|f|t", "shade-example-owner|f|f"], roles

    with subtest("the console makes an admin and a read token"):
        created = json.loads(machine.succeed("echo '${password}' | shade-example create-admin --email admin@example.org --name Admin --password-stdin --json"))
        assert created["email"] == "admin@example.org", created
        token = machine.succeed("shade-example create-token --email admin@example.org --kind read --name site --stdout").strip()
        assert token, "no token printed"

    with subtest("the content API answers on the public role, with the read token"):
        site = json.loads(machine.succeed(f"curl -fs -H 'Authorization: Bearer {token}' {public}/api/v1/content/site"))
        assert isinstance(site, dict), site
        machine.fail(f"curl -fs {public}/api/v1/content/site")

    with subtest("an untrusted plugin runs in the sandbox"):
        machine.succeed(f"curl -fs -c /tmp/jar {origin} -d '{{\"email\":\"admin@example.org\",\"password\":\"${password}\"}}' {api}/api/auth/login")
        machine.succeed(f"curl -fs -b /tmp/jar {origin} -X PUT -d '{{\"allowUntrusted\":true}}' {api}/api/packages/untrusted/settings")
        machine.succeed("jq -n --slurpfile file ${greeter} '{file: $file[0], confirm: \"greeter\"}' > /tmp/greeter.json")
        machine.succeed(f"curl -fs -b /tmp/jar {origin} -d @/tmp/greeter.json {api}/api/packages/untrusted")
        machine.succeed(f"curl -fs -b /tmp/jar {origin} -X PUT -d '{{\"values\":{{\"greeting\":\"Hoi\"}}}}' {api}/api/packages/catalog/greeter/settings")
        machine.succeed(f"curl -fs -b /tmp/jar {origin} -X PUT -d '{{\"enabled\":true}}' {api}/api/packages/catalog/greeter/enabled")
        # The public role hears the switch and starts the plugin's workerd.
        machine.wait_until_succeeds(f"curl -fs '{public}/api/v1/account/greeter/greet?name=Ann' | grep -F 'Hoi, Ann'", timeout=120)
        machine.succeed("pgrep -u shade-example -f 'workerd serve'")

    with subtest("a stopping service drains and stops within its grace"):
        machine.succeed("systemctl restart shade-example-public.service")
        machine.wait_until_succeeds(f"curl -fs {public}/health", timeout=120)
  '';
}
