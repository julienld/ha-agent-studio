# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Test address handling and the HTTP boundary without using a real home."""

import http.client
import json
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from agent_studio.relay import LocalServer, Relay, destination

PATH = "/private_test_fixture_only"
URL = "http://192.168.1.14:9584" + PATH


class Addresses(unittest.TestCase):
    def test_access(self):
        self.assertEqual(destination(URL, True), ("192.168.1.14", 9584, PATH + "/readonly"))
        self.assertEqual(destination(URL, False)[2], PATH)
        for choice in (True, False):
            self.assertEqual(destination(URL + "/readonly/", choice)[2], PATH + "/readonly")
        self.assertEqual(destination("http://[fd00::2]:9584" + PATH, True)[0], "fd00::2")

    def test_invalid(self):
        for bad in ("", URL + "?x", URL + "#", URL + "/other", URL + "\r\n",
                    "http://homeassistant:8123/api/mcp", "https://example.org:9584" + PATH,
                    *("http://" + name + ":9584" + PATH for name in (
                        "127.0.0.1", "localhost", "192.168.0.1@example.org",
                        "169.254.169.254", "8.8.8.8", "user@10.0.0.1", "[::1]"))):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                destination(bad, True)
        for flag in (None, "false", 0):
            with self.assertRaises(ValueError):
                destination(URL, flag)


class Fake(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        self.server.received.append((self.path, dict(self.headers)))
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.send_response(data["status"])
        self.send_header("Content-Type", "application/json")
        self.send_header("Location", URL)
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())


class Transport(unittest.TestCase):
    def setUp(self):
        self.upstream = HTTPServer(("127.0.0.1", 0), Fake)
        self.upstream.received = []
        self.proxy = LocalServer(("127.0.0.1", 0), Relay)
        self.proxy.destination = (*self.upstream.server_address, PATH + "/readonly")
        for server in (self.upstream, self.proxy):
            thread = threading.Thread(target=server.serve_forever, args=(0.02,), daemon=True)
            thread.start()
            self.addCleanup(server.server_close)
            self.addCleanup(thread.join, 1)
            self.addCleanup(server.shutdown)

    def call(self, path="/mcp", status=200, message="ok", **extra):
        conn = http.client.HTTPConnection(*self.proxy.server_address, timeout=3)
        self.addCleanup(conn.close)
        headers = {"Content-Type": "application/json", "Host": "127.0.0.1:9586", **extra}
        conn.request("POST", path, json.dumps(dict(status=status, message=message)), headers)
        response = conn.getresponse()
        self.assertIsNone(response.getheader("Location"))
        payload = response.read()
        self.assertNotIn(PATH.encode(), payload)
        return response.status

    def test_target_and_headers(self):
        self.assertEqual(self.call(Authorization="sensitive", Cookie="session"), 200)
        (path, headers), = self.upstream.received
        self.assertEqual(path, PATH + "/readonly")
        self.assertNotIn("Authorization", headers)
        self.assertNotIn("Cookie", headers)

    def test_no_redirects_or_secret_echoes(self):
        self.assertEqual(self.call(status=302), 502)
        self.assertEqual(self.call(message=URL), 502)
        self.assertEqual(self.call(status=401), 401)
        self.assertEqual(len(self.upstream.received), 3)

    def test_only_fixed_local_route(self):
        self.assertEqual(self.call("/mcp/../"), 404)
        self.assertEqual(self.call(Origin="http://example.org"), 403)
        self.assertEqual(self.call(Host="example.org"), 403)
        self.assertEqual(self.upstream.received, [])


if __name__ == "__main__":
    unittest.main()
