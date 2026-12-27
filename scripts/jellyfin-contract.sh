#!/usr/bin/env sh
set -eu

cd "$(dirname "$0")/.."
./node_modules/.bin/tsc --noEmit -p scripts/jellyfin

image='jellyfin/jellyfin:12.4@sha256:fea863d0cd9ec445985d9c75fc6ed64e38a1d2766cf0c250a33d553f4fc1b771'
container=$(docker run --detach --rm --network=none --pull=missing \
  --user 1000:1000 --cap-drop=ALL --security-opt=no-new-privileges \
  --tmpfs /config:mode=1777,size=3g --tmpfs /cache:mode=1777,size=3g \
  --tmpfs /media:mode=1777,size=64m --env DOTNET_PROCESSOR_COUNT=2 \
  "$image" --nowebclient --nonetchange)

cleanup() {
  docker rm --force "$container" > /dev/null
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

JELLYFIN_CONTRACT_CONTAINER="$container" \
  ./node_modules/.bin/vitest run --config scripts/jellyfin/vitest.config.ts
