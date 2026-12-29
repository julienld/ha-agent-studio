# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""One fixed destination for HA-MCP's stateless HTTP transport."""

import http.client
import ipaddress
import json
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

NETWORKS = tuple(ipaddress.ip_network(n) for n in (
    "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7",
))
MAX_BODY = 8 * 1024 * 1024
MAX_RESULT = 32 * 1024 * 1024


def destination(value: str, read_only: bool) -> tuple[str, int, str]:
    """Accept the generated direct address, never an arbitrary HTTP service."""
    if not isinstance(value, str) or type(read_only) is not bool:
        raise ValueError("Invalid options")
    if not value.isascii() or any(ord(c) <= 32 for c in value):
        raise ValueError("Invalid URL")
    url = urlsplit(value)
    host = url.hostname
    if (url.scheme != "http" or not host or not url.port or url.username is not None
            or "?" in value or "#" in value or "\\" in value):
        raise ValueError("Use the direct HTTP connection URL")
    if host not in {"homeassistant", "homeassistant.local"}:
        address = ipaddress.ip_address(host)
        if "%" in host or not any(address in net for net in NETWORKS):
            raise ValueError("Use a private LAN address")
    if not re.fullmatch(r"/private_[A-Za-z0-9_-]{12,256}(/readonly)?/?", url.path):
        raise ValueError("Use the generated HA-MCP direct path")
    path = url.path.rstrip("/")
    if read_only and not path.endswith("/readonly"):
        path += "/readonly"
    return host, url.port, path


class Relay(BaseHTTPRequestHandler):
    timeout = 30

    def log_message(self, *args):
        # Request paths and error details may include credentials.
        pass

    def do_POST(self):
        if self.path != "/mcp":
            return self.send_error(404)
        if self.headers.get("Origin") or self.headers.get("Host") != "127.0.0.1:9586":
            return self.send_error(403)
        if self.headers.get_content_type() != "application/json":
            return self.send_error(415)
        if self.headers.get("Transfer-Encoding") or len(self.headers.get_all("Content-Length", [])) != 1:
            return self.send_error(411)
        try:
            length = int(self.headers["Content-Length"])
        except ValueError:
            return self.send_error(400)
        if not 0 < length <= MAX_BODY:
            return self.send_error(413)
        body = self.rfile.read(length)
        if len(body) != length:
            return self.send_error(400)
        host, port, path = self.server.destination
        connection = http.client.HTTPConnection(host, port, timeout=120)
        headers = {"Accept": "application/json, text/event-stream", "Content-Type": "application/json"}
        for name in ("MCP-Protocol-Version", "Mcp-Session-Id"):
            if self.headers.get(name):
                headers[name] = self.headers[name]
        try:
            # No redirects, cookies, agent-provided authorization, or proxy environment.
            connection.request("POST", path, body=body, headers=headers)
            upstream = connection.getresponse()
            if not 200 <= upstream.status < 300:
                return self.send_error(upstream.status if 400 <= upstream.status <= 599 else 502)
            result = upstream.read(MAX_RESULT + 1)
            if len(result) > MAX_RESULT:
                return self.send_error(502)
            # Do not reflect an upstream diagnostic containing the original URL.
            if path.split("/")[1].encode() in result:
                return self.send_error(502)
            self.send_response(upstream.status)
            self.send_header("Content-Length", str(len(result)))
            self.send_header("Cache-Control", "no-store")
            for name in ("Content-Type", "Mcp-Session-Id", "MCP-Protocol-Version"):
                if upstream.getheader(name):
                    self.send_header(name, upstream.getheader(name))
            self.end_headers()
            self.wfile.write(result)
        except (OSError, http.client.HTTPException, ValueError):
            self.send_error(502)
        finally:
            connection.close()

    def do_GET(self):
        self.send_response(405)
        self.send_header("Allow", "POST")
        self.end_headers()

    do_DELETE = do_GET


class LocalServer(ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        print("Relay request failed.", file=sys.stderr)


if __name__ == "__main__":
    try:
        options = json.load(sys.stdin)
        target = destination(options["ha_mcp_url"], options["read_only"])
    except (ValueError, TypeError, KeyError):
        sys.exit("Check HA-MCP options. Use a generated direct HTTP URL on your LAN.")
    with LocalServer(("127.0.0.1", 9586), Relay) as server:
        server.destination = target
        print("HA-MCP relay ready.", flush=True)
        server.serve_forever()
