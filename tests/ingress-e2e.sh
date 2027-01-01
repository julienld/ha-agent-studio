#!/usr/bin/env bash
# Adapted from Marc-Andrew1503/t3-code-for-homeassistant v0.1.18 (MIT).
# On an isolated Linux Docker host with 172.30.32.0/28 available:
#   (cd tests/ingress-e2e && npm ci && npx playwright install --with-deps chromium-headless-shell)
#   bash tests/ingress-e2e.sh IMAGE
set -euo pipefail

image="${1:?usage: bash tests/ingress-e2e.sh IMAGE}"
cd "$(dirname "${BASH_SOURCE[0]}")/ingress-e2e"
network="agent-studio-e2e-$$-$RANDOM"
app="$network-app"
supervisor="$network-supervisor"
prefix=/api/hassio_ingress/e2etoken
origin=http://ha.example

fail() {
    printf 'Ingress test failed: %s\n' "$1" >&2
    exit 1
}

cleanup() {
    docker rm -fv "$supervisor" "$app" >/dev/null 2>&1 || true
    docker network rm "$network" >/dev/null 2>&1 || true
}
docker network create --subnet 172.30.32.0/28 "$network" >/dev/null
trap cleanup EXIT
docker create --name "$app" --network "$network" --ip 172.30.32.3 \
    --volume /data "$image" >/dev/null
# The destination is deliberately unused. Confirm the real T3 client receives
# its project settings, not just that the correct JSON exists on disk.
stub=$(mktemp)
printf '%s\n' '{"ha_mcp_url":"http://172.30.32.2:9584/private_ingress_fixture","read_only":true}' > "$stub"
docker cp "$stub" "$app:/data/options.json"
rm -f "$stub"
docker start "$app" >/dev/null
# Reuse Debian nginx from the tested image. Only the simulated HA endpoint
# is published, on a random loopback port. Use no real options or secrets.
docker run -d --name "$supervisor" --network "$network" --ip 172.30.32.2 \
    -p 127.0.0.1::18123 --no-healthcheck \
    -v "$PWD/supervisor.conf:/supervisor.conf:ro" \
    --entrypoint nginx "$image" -c /supervisor.conf -g 'daemon off;' >/dev/null
base="http://$(docker port "$supervisor" 18123/tcp)"
deadline=$((SECONDS + ${READY_TIMEOUT:-150}))
until [[ $(curl --max-time 4 -s -o /dev/null -w '%{http_code}' "$base$prefix/") == 200 ]]; do
    [[ $(docker inspect -f '{{.State.Running}}' "$app") == true ]] || fail "add-on exited"
    [[ $(docker inspect -f '{{.State.Running}}' "$supervisor") == true ]] || fail "proxy exited"
    (( SECONDS < deadline )) || fail "timed out waiting for ingress"
    sleep 2
done

expect_status() {
    local expected="$1" source="$2" path="$3" code
    shift 3
    code="$(docker exec "$source" curl --max-time 5 -s -o /dev/null -w '%{http_code}' \
        -H "X-Forwarded-Host: ha.example" -H "X-Forwarded-Proto: http" \
        "$@" "http://172.30.32.3:8099$path")"
    [[ $code == "$expected" ]] || fail "$path expected $expected, received $code"
}

admin=(-H "X-Remote-User-Groups: system-admin")
ingress=(-H "X-Ingress-Path: $prefix")
pair=(-X POST -H "Origin: $origin" -H "X-Agent-Studio: pair")
expect_status 403 "$app" / "${admin[@]}" "${ingress[@]}"
expect_status 403 "$supervisor" / "${ingress[@]}"
expect_status 400 "$supervisor" / "${admin[@]}" -H "X-Ingress-Path: /unexpected"
expect_status 403 "$supervisor" /_ingress/shim.js "${ingress[@]}" -H "X-Remote-User-Groups: system-users"
expect_status 403 "$supervisor" /_ingress/setup/index.html "${ingress[@]}" -H "X-Remote-User-Groups: system-users"
expect_status 200 "$supervisor" /_ingress/setup/index.html "${ingress[@]}" "${admin[@]}"
expect_status 403 "$supervisor" /_ingress/pair "${ingress[@]}" "${pair[@]}" -H "X-Remote-User-Groups: system-admin-guest"
expect_status 405 "$supervisor" /_ingress/pair "${ingress[@]}" "${admin[@]}"
expect_status 403 "$supervisor" /_ingress/pair "${admin[@]}" -X POST "${ingress[@]}" -H "Origin: $origin"
expect_status 403 "$supervisor" /_ingress/pair "${admin[@]}" "${ingress[@]}" -X POST -H "X-Agent-Studio: pair" -H "Origin: https://other.example"
if docker exec "$supervisor" curl -s --max-time 3 -o /dev/null http://172.30.32.3:3773/; then
    fail "T3 is exposed to other containers"
fi
echo 'PASS: only Supervisor admin requests reach the panel'

node e2e.mjs "$base" e2etoken
if docker logs "$supervisor" 2>&1 | grep -F 'HA-ROOT-LEAK' >/dev/null; then
    fail "a request escaped the ingress prefix"
fi
echo 'PASS: no request escaped the ingress prefix'
