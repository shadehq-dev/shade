# SHADE built natively (decision 0005 point 5): the same API bundle, admin files, migrations and console commands as
# the image (apps/api/Dockerfile), from the same lockfile. Experimental in 0.1 (decision 0005 point 8).
#
# The pnpm dependencies are one fixed-output download pinned by `pnpmDeps.hash`; the build itself has no network. A
# change to pnpm-lock.yaml changes that hash: build once with `hash = ""` and copy the hash Nix prints.
{
  lib,
  stdenv,
  nodejs_26,
  pnpm_12,
  fetchPnpmDeps,
  pnpmConfigHook,
  autoPatchelfHook,
  makeWrapper,
  postgresql_18,
  geist-font,
}:
let
  nodejs = nodejs_26;
  pnpm = pnpm_12;
  version = (lib.importJSON ../shade/package.json).version;
  # What the image's build stage copies, and nothing else (test/scripts/dockerfile.test.ts holds the image to the same list).
  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.difference
      (lib.fileset.unions [
        ../package.json
        ../pnpm-lock.yaml
        ../pnpm-workspace.yaml
        ../.pnpmfile.cjs
        ../tsconfig.base.json
        ../LICENSE
        ../NOTICE
        ../scripts/install-guard.mjs
        ../apps/api
        ../apps/admin
        ../shade
        ../packages/svg
        ../docs/releases/operator-steps.json
      ])
      (lib.fileset.unions (map lib.fileset.maybeMissing [
        ../apps/api/node_modules
        ../apps/api/dist
        ../apps/admin/node_modules
        ../apps/admin/.nuxt
        ../apps/admin/.output
        ../shade/node_modules
        ../packages/svg/node_modules
      ]));
  };
  # The two filters of the image's install: the API and the admin with what they use.
  pnpmWorkspaces = [ "@shadestack/api..." "@shadestack/admin..." ];
in
stdenv.mkDerivation (finalAttrs: {
  pname = "shade";
  inherit version src pnpmWorkspaces;

  pnpmDeps = fetchPnpmDeps {
    inherit (finalAttrs) pname version src pnpmWorkspaces;
    inherit pnpm;
    fetcherVersion = 5;
    hash = "sha256-Xw3VDT7WjTiCz3UN1D2FOxeDyprOnKTcdDkIDU7R0Fs=";
  };

  nativeBuildInputs = [ nodejs pnpm pnpmConfigHook autoPatchelfHook makeWrapper ];
  # workerd is prebuilt for glibc and libstdc++: patched to the Nix store's (postFixup). sharp stays as published: its
  # addon only loads into Node, whose own libraries it uses, and patching it makes it crash on load.
  buildInputs = [ stdenv.cc.cc.lib ];
  dontAutoPatchelf = true;
  dontStrip = true;
  dontPatchELF = true;
  postFixup = ''
    autoPatchelf $out/lib/shade/node_modules/@cloudflare
  '';

  env = {
    NUXT_TELEMETRY_DISABLED = "1";
    CI = "1";
  };

  # The admin's typefaces, Geist and Geist Mono: the image's build downloads them (@nuxt/fonts), which a build without
  # network cannot. nixpkgs' copies go into the admin's public folder, where @nuxt/fonts' local provider finds them first.
  preBuild = ''
    mkdir -p apps/admin/public/fonts
    for font in ${geist-font}/share/fonts/truetype/{Geist,GeistMono}-*.ttf; do
      case $font in *"["*) ;; *) cp "$font" apps/admin/public/fonts/ ;; esac
    done
  '';

  buildPhase = ''
    runHook preBuild
    pnpm --filter @shadestack/admin build
    pnpm --filter @shadestack/api build
    runHook postBuild
  '';

  # The image's /app, under lib/shade: server.mjs, console/, admin/, the migrations, the release file, the locales and
  # the two native packages, sharp and workerd, at the versions the lockfile pins.
  installPhase = ''
    runHook preInstall
    app=$out/lib/shade
    mkdir -p $app/releases $app/node_modules
    cp -r apps/api/dist/. $app/
    cp -r apps/admin/.output/public $app/admin
    cp -r shade/kernel/db/migrations $app/migrations
    cp docs/releases/operator-steps.json $app/releases/
    cp -r shade/locales $app/locales
    # `shade install` sets up Docker Compose and /etc/shade: the image's way, not this one.
    rm -f $app/console/install.mjs $app/console/install.mjs.map
    # Each native package with the packages beside it in pnpm's store (its own dependencies), links resolved.
    for package in sharp workerd; do
      cp -rL --no-preserve=mode "$(dirname "$(readlink -f apps/api/node_modules/$package)")/." $app/node_modules/
    done
    # sharp's builds for musl come along on Linux; they are never loaded on glibc and cannot be patched.
    rm -rf $app/node_modules/@img/*linuxmusl*
    chmod +x $app/node_modules/@cloudflare/workerd-*/bin/workerd
    workerd=$(${lib.getExe nodejs} -p "require('$app/node_modules/workerd').default")

    common=(
      --set-default NODE_ENV production
      --set-default ADMIN_DIST $app/admin
      --set-default MIGRATIONS_DIR $app/migrations
      --set-default OPERATOR_STEPS_FILE $app/releases/operator-steps.json
      --set-default LOCALES_DIR $app/locales
      --set-default SHADE_WORKERD_PATH "$workerd"
      --set-default SHADE_BACKUP_PG_DUMP ${postgresql_18}/bin/pg_dump
      --set-default SHADE_BACKUP_PG_RESTORE ${postgresql_18}/bin/pg_restore
    )
    makeWrapper ${lib.getExe nodejs} $out/bin/shade-server "''${common[@]}" --add-flags $app/server.mjs
    # One console command: `shade-console create-admin …` runs console/create-admin.mjs.
    makeWrapper ${lib.getExe nodejs} $out/libexec/shade-console-node "''${common[@]}"
    cat > $out/bin/shade-console <<'EOF'
    #!@shell@
    if [ $# -eq 0 ]; then
      echo "usage: shade-console <command> [arguments]; the commands:" $(cd @app@/console && ls *.mjs | sed 's/[.]mjs$//') >&2
      exit 64
    fi
    command=$1
    shift
    case $command in
      */* | .*) echo "shade-console: no command $command" >&2; exit 64 ;;
    esac
    [ -f "@app@/console/$command.mjs" ] || { echo "shade-console: no command $command" >&2; exit 64; }
    exec @node@ "@app@/console/$command.mjs" "$@"
    EOF
    substituteInPlace $out/bin/shade-console \
      --replace-fail @shell@ ${stdenv.shell} \
      --replace-fail @app@ $app \
      --replace-fail @node@ $out/libexec/shade-console-node
    chmod +x $out/bin/shade-console
    runHook postInstall
  '';

  doInstallCheck = true;
  # The patched native packages load: sharp's libvips, and workerd at the version SHADE pins.
  installCheckPhase = ''
    runHook preInstallCheck
    ${lib.getExe nodejs} -e "require('$out/lib/shade/node_modules/sharp')"
    "$(${lib.getExe nodejs} -p "require('$out/lib/shade/node_modules/workerd').default")" --version
    runHook postInstallCheck
  '';

  passthru = { inherit nodejs; };

  meta = {
    description = "SHADE's API, admin screens and console commands, built for NixOS";
    homepage = "https://docs.shadehq.dev";
    license = lib.licenses.asl20;
    platforms = [ "x86_64-linux" "aarch64-linux" ];
    mainProgram = "shade-server";
  };
})
