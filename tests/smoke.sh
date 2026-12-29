#!/usr/bin/env bash
# Usage: bash tests/smoke.sh IMAGE (native Linux Docker, no published ports)
set -euo pipefail

image=${1:?Provide the locally built image tag}
docker image inspect "$image" >/dev/null
tests=$(cd "$(dirname "$0")" && pwd)
token=$(openssl rand -hex 32)
network="studio-smoke-$(openssl rand -hex 6)"
app="$network-app"
mock="$network-mock"
data=$(mktemp -d)

# Simulate Supervisor writing root-owned options while the app is stopped.
data_command() {
    docker run --rm -i --network none --user 0 -v "$data:/data" --entrypoint "$1" "$image" "${@:2}"
}

write_options() {
    printf '{"ha_mcp_url":"%s","read_only":true}\n' "$1" |
        data_command sh -ec 'cat > /data/options.json && chmod 0644 /data/options.json'
}

cleanup() {
    if (( $? != 0 )); then
        docker logs --tail 50 "$app" 2>&1 | sed "s/$token/[redacted]/g" >&2 || true
    fi
    docker rm -f "$app" "$mock" >/dev/null 2>&1 || true
    docker network rm "$network" >/dev/null 2>&1 || true
    data_command chown -R "$(id -u):$(id -g)" /data
    rm -rf -- "$data"
}
trap cleanup EXIT

studio() {
    docker exec -i --user studio "$app" "$@"
}

check_startup() {
    echo "Checking $1"
    local ready=false logs
    for _ in {1..90}; do
        if studio curl -fsS --max-time 2 -o /dev/null \
            http://127.0.0.1:3773/.well-known/t3/environment 2>/dev/null &&
            studio python3 -c 'import socket; socket.create_connection(("127.0.0.1", 8099), 2).close()' 2>/dev/null; then
            ready=true
            break
        fi
        [[ $(docker inspect -f '{{.State.Running}}' "$app") == true ]] || break
        sleep 1
    done
    if [[ $ready != true ]]; then
        echo "T3 or ingress did not become ready" >&2
        return 1
    fi
    logs=$(docker logs "$app" 2>&1)
    if [[ $logs == *"$token"* ]]; then
        echo "Private MCP path found in container logs" >&2
        return 1
    fi
    studio sh -ec 'test ! -r /data/options.json && test -w /data/workspace'
    # From another container only the ingress listener should accept TCP.
    docker exec -i "$mock" python3 - "$app" <<'PY'
import socket
import sys

host = sys.argv[1]
with socket.create_connection((host, 8099), timeout=3):
    pass
for port in (3773, 9586):
    with socket.socket() as sock:
        sock.settimeout(3)
        assert sock.connect_ex((host, port)) != 0, f"{port} is exposed outside loopback"
PY
}

check_project() {
    studio python3 - "$1" "${project:-}" <<'PY'
import json
import socket
import sqlite3
import sys
from pathlib import Path

mode, previous = sys.argv[1:]
root = Path("/data/t3/userdata")
db = sqlite3.connect(f"file:{root}/statev2.sqlite?mode=ro", uri=True)
rows = db.execute("""
    SELECT project_id FROM projection_projects
    WHERE workspace_root='/data/workspace' AND deleted_at IS NULL AND archived_at IS NULL
""").fetchall()
assert len(rows) == 1, "Expected exactly one active workspace project"
project = rows[0][0]
marker = Path("/data/workspace/.smoke")
if previous:
    assert project == previous and marker.read_text() == project, "Workspace did not persist"
else:
    marker.write_text(project)
path = root / "settings.json"
raw = path.read_text(encoding="utf-8") if path.exists() else "{}"
assert "private_" not in raw, "Private MCP path found in T3 settings"
settings = json.loads(raw)
assert "ha-mcp" not in settings.get("mcpServers", {}), "MCP registered globally"
overrides = settings.get("projectSettingsOverrides", {}).get(project, {})
servers = overrides.get("mcpServers", {})
if mode == "connected":
    server = servers["ha-mcp"]
    assert server["enabled"] and server["transport"]["type"] == "http"
    assert server["transport"]["url"] == "http://127.0.0.1:9586/mcp"
else:
    assert "ha-mcp" not in servers, "MCP still configured"
    with socket.socket() as sock:
        assert sock.connect_ex(("127.0.0.1", 9586)) != 0, "Relay still listening"
print(project)
PY
}

check_mcp() {
    studio python3 - <<'PY'
import http.client
import json

version = "2025-06-18"
headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream"}

for method in ("GET", "DELETE"):
    connection = http.client.HTTPConnection("127.0.0.1", 9586, timeout=5)
    connection.request(method, "/mcp")
    assert connection.getresponse().status == 405, f"Unexpected response to {method}"
    connection.close()

def post(method, params, request_id=None):
    message = {"jsonrpc": "2.0", "method": method, "params": params}
    if request_id is not None:
        message["id"] = request_id
    connection = http.client.HTTPConnection("127.0.0.1", 9586, timeout=5)
    connection.request("POST", "/mcp", json.dumps(message), headers)
    response = connection.getresponse()
    body = response.read()
    connection.close()
    if request_id is None:
        assert response.status == 202, (method, response.status)
        return
    assert response.status == 200, (method, response.status)
    if method == "initialize":
        headers["Mcp-Session-Id"] = response.headers["Mcp-Session-Id"]
        headers["MCP-Protocol-Version"] = version
    reply = json.loads(body)
    assert reply["jsonrpc"] == "2.0" and reply["id"] == request_id
    return reply["result"]

result = post("initialize", {"protocolVersion": version, "capabilities": {},
                             "clientInfo": {"name": "smoke", "version": "1"}}, 1)
assert result["serverInfo"]["name"] == "mock-ha" and result["protocolVersion"] == version
post("notifications/initialized", {})
tool, = post("tools/list", {}, 2)["tools"]
assert tool["name"] == "read_temperature"
reading = post("tools/call", {"name": tool["name"], "arguments": {}}, 3)
assert reading["content"][0]["text"] == "21.5 °C"
PY
}

docker network create --internal "$network" >/dev/null
docker run -d --name "$mock" --network "$network" -e "MCP_PATH=/private_$token" \
    -v "$tests/mock_ha.py:/mock_ha.py:ro" --entrypoint python3 "$image" /mock_ha.py >/dev/null
mock_ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$mock")

write_options ""
docker run -d --name "$app" --network "$network" -v "$data:/data" "$image" >/dev/null
check_startup "offline start"
project=$(check_project offline)

docker stop "$app" >/dev/null
write_options "http://$mock_ip:9584/private_$token"
docker start "$app" >/dev/null
check_startup "read-only connection"
check_project connected >/dev/null
check_mcp

docker restart "$app" >/dev/null
check_startup "restart"
check_project connected >/dev/null
check_mcp

docker stop "$app" >/dev/null
write_options ""
docker start "$app" >/dev/null
check_startup "disabled connection"
check_project offline >/dev/null
echo "Agent Studio smoke test passed"
