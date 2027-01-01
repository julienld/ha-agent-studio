#!/usr/bin/env bash
# Adapted from Marc-Andrew1503/t3-code-for-homeassistant v0.1.18 (MIT).
# The parent watches both T3 and this process, which becomes nginx.
set +x
set -euo pipefail
umask 077

readonly server=http://127.0.0.1:3773
readonly runtime=/run/agent-studio-ingress
readonly previous=/data/ingress-session-id
readonly config=/opt/studio/ingress/nginx.conf

fail() {
    printf 'Agent Studio ingress: %s\n' "$1" >&2
    exit 1
}

t3_auth() {
    timeout 30s runuser -u studio -- env -i \
        PATH=/usr/local/bin:/usr/bin:/bin HOME=/data/home T3CODE_HOME=/data/t3 \
        T3CODE_TELEMETRY_ENABLED=false DISABLE_AUTOUPDATER=1 \
        /usr/local/bin/t3 auth "$@" 2>/dev/null
}

install -d -m 0700 "$runtime"
# Only the presence of a connector is exposed to the launch page.
if [[ ${STUDIO_SETUP:-0} == 1 ]]; then
    echo 'set $studio_setup 1;' > "$runtime/state.conf"
else
    echo 'set $studio_setup 0;' > "$runtime/state.conf"
fi
until curl -fs --max-time 2 -o /dev/null "$server/.well-known/t3/environment"; do
    (( SECONDS < 120 )) || fail "T3 did not become ready"
    sleep 1
done

# Only the previous session ID survives a restart. A user may already have
# revoked it, or it may have expired during downtime.
if [[ -s $previous ]]; then
    read -r old_id < "$previous"
    if [[ $old_id =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.:-]*$ ]]; then
        t3_auth session revoke "$old_id" >/dev/null ||
            printf '%s\n' "Agent Studio ingress: could not revoke previous session" >&2
    fi
fi

issued="$(t3_auth session issue --label 'Agent Studio Ingress' --ttl 365d --json)" ||
    fail "could not issue a T3 session"
token="$(jq -er '.token | strings' <<< "$issued" 2>/dev/null)" ||
    fail "missing T3 session token"
id="$(jq -er '.sessionId | strings' <<< "$issued" 2>/dev/null)" ||
    fail "missing T3 session ID"
[[ $token =~ ^[A-Za-z0-9._~+/=-]+$ && $id =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.:-]*$ ]] ||
    fail "invalid T3 session"
printf '%s\n' "$id" > "$previous.tmp"
mv -f "$previous.tmp" "$previous"

# Check that the CLI and the running server agree on the session before
# opening the listener. Keep credentials out of command arguments and logs.
printf 'Authorization: Bearer %s\n' "$token" |
    curl -fs --max-time 5 -H @- "$server/api/auth/session" |
    jq -e '.authenticated == true' >/dev/null 2>&1 ||
    fail "T3 rejected the ingress session"
printf 'proxy_set_header Authorization "Bearer %s";\n' "$token" > "$runtime/bearer.conf"
unset issued token
nginx -tq -c "$config" >/dev/null 2>&1 || fail "invalid nginx configuration"
exec nginx -c "$config" -g 'daemon off;'
