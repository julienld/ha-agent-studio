# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Tiny MCP server for the isolated Docker smoke test. No real HA connection."""

import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer

VERSION = "2025-06-18"
SESSION = "smoke-session"
TOOL = {
    "name": "read_temperature",
    "description": "Read a simulated temperature.",
    "inputSchema": {"type": "object", "properties": {}},
    "annotations": {"readOnlyHint": True},
}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        # The request target contains a private path.
        pass

    def do_POST(self):
        if self.path != os.environ["MCP_PATH"] + "/readonly":
            return self.send_error(404)
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        method = request["method"]
        if method == "initialize":
            result = {
                "protocolVersion": VERSION,
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "mock-ha", "version": "1"},
            }
        elif self.headers.get("Mcp-Session-Id") != SESSION:
            return self.send_error(404, "Missing or wrong MCP session")
        elif self.headers.get("MCP-Protocol-Version") != VERSION:
            return self.send_error(400, "Missing or wrong MCP version")
        elif method == "notifications/initialized":
            self.send_response(202)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        elif method == "tools/list":
            result = {"tools": [TOOL]}
        elif method == "tools/call" and request["params"]["name"] == TOOL["name"]:
            result = {"content": [{"type": "text", "text": "21.5 °C"}]}
        else:
            return self.send_error(400, "Unexpected MCP request")

        body = json.dumps({"jsonrpc": "2.0", "id": request["id"], "result": result}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        if method == "initialize":
            self.send_header("Mcp-Session-Id", SESSION)
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    HTTPServer(("0.0.0.0", 9584), Handler).serve_forever()
