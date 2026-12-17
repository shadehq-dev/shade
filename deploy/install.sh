#!/bin/sh
# SHADE's one-line installer for a bare server (Ubuntu or Debian): installs Docker when it is missing, puts the
# `shade` script from SHADE's image on the PATH, then runs `shade install` with the arguments given:
#
#   curl -fsSL https://raw.githubusercontent.com/shadehq-dev/shade/main/deploy/install.sh | sudo sh -s -- \
#     --api-domain api.example.com --email ops@example.com --version 0.1.0-next.2
#
# The release to install is --version, or SHADE_VERSION; without either, the newest 0.1.0-next.* tag on the registry
# is used. Everything else is asked for on a terminal, or given as flags (see `shade install --help`).
set -eu

say() { printf '%s\n' "$*"; }
fail() { printf 'install: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || fail 'run it as root: curl -fsSL …/install.sh | sudo sh -s -- …'

# Docker, when the server does not have it: the official convenience script (docker-ce and the Compose plugin, which
# SHADE needs at 2.23.1 or newer). Only Debian and Ubuntu are detected; anything else gets the manual's address.
if ! command -v docker >/dev/null 2>&1; then
  . /etc/os-release 2>/dev/null || fail "no /etc/os-release: is this Ubuntu or Debian? Install Docker by hand: https://docs.docker.com/engine/install/"
  case ${ID:-} in
    ubuntu|debian) ;;
    *) fail "unsupported distribution ${ID:-unknown} (Ubuntu and Debian are detected): install Docker by hand: https://docs.docker.com/engine/install/" ;;
  esac
  say 'Installing Docker...'
  command -v curl >/dev/null 2>&1 || { apt-get update -qq && apt-get install -y -qq curl ca-certificates >/dev/null; }
  curl -fsSL https://get.docker.com | sh >/dev/null || fail 'Docker could not be installed (see above)'
  command -v docker >/dev/null 2>&1 || fail 'Docker did not come up after the install'
fi
docker info >/dev/null 2>&1 || { systemctl start docker 2>/dev/null || true; docker info >/dev/null 2>&1 || fail 'Docker does not answer: is it running? (systemctl start docker)'; }
command -v systemctl >/dev/null 2>&1 && systemctl enable docker >/dev/null 2>&1 || true

# The release: --version, SHADE_VERSION, or the newest pre-release tag on the registry.
version=''
prev=''
for arg in "$@"; do
  if [ "$prev" = --version ]; then version=$arg; fi
  prev=$arg
done
version=${version:-${SHADE_VERSION:-}}
if [ -z "$version" ]; then
  say 'Finding the newest pre-release...'
  version=$(curl -fsSL 'https://ghcr.io/v2/shadehq-dev/shade/tags/list' \
    | sed -n 's/.*"tags":\[\(.*\)\].*/\1/p' \
    | tr ',' '\n' | sed -n 's/.*"\(0\.1\.0-next\.[0-9]*\)".*/\1/p' | sort -t. -k4 -n | tail -n 1)
  [ -n "$version" ] || fail 'no pre-release found on the registry: give one with --version (see the changelog)'
fi
image="ghcr.io/shadehq-dev/shade:$version"

say "Pulling $image..."
docker pull --quiet "$image" >/dev/null || fail "could not pull $image"

say 'Installing the shade script...'
docker run --rm "$image" cat deploy/shade > /usr/local/bin/shade.new || fail "could not read the shade script from $image"
chmod 755 /usr/local/bin/shade.new && mv /usr/local/bin/shade.new /usr/local/bin/shade

say "Running: shade install --version $version $*"
exec /usr/local/bin/shade install --version "$version" "$@"
