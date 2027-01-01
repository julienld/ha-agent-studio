import assert from "node:assert/strict";
import test from "node:test";
import { parseDirect } from "../agent_studio/ingress/setup/parse.mjs";

const path = "/private_test_fixture_only";
const url = "http://192.168.1.14:9584" + path;
const direct = address => "- " + address + " (direct access)";
const form = (...lines) => ({
  description_placeholders: { connect_url: ["Connect URL(s):", ...lines].join("\n") },
});

function reject(input, message) {
  assert.throws(() => parseDirect(input), error => {
    assert.equal(error.message, message);
    assert.equal(error.cause, undefined);
    assert.ok(!error.stack.includes(path));
    return true;
  });
}

test("reads only labelled direct bullets from the connect URL hint", () => {
  const input = {
    get data_schema() { throw new Error("Unexpected schema read"); },
    description_placeholders: {
      get oauth_creds() { throw new Error("Unexpected credential read"); },
      connect_url: [
        "Adresses",
        "- https://cloud.example.org/api/webhook/example",
        "- http://192.168.1.14:8123/api/webhook/example",
        direct(url),
      ].join("\r\n"),
    },
  };
  assert.deepEqual(parseDirect(input), { url, port: 9584 });
});

test("missing, pending, webhook, placeholder and prose hints provide no endpoint", () => {
  for (const input of [
    null, {}, { description_placeholders: { connect_url: [direct(url)] } },
    { description_placeholders: { oauth_creds: direct(url) } },
    form("The server is starting."), form("- /api/webhook/example"),
    form(direct("http://<home-assistant-ip>:9584" + path)),
    form("Direct access from the Home Assistant machine: " + url),
    form("- " + url), form("- " + url + " (direct access) and more"),
  ]) reject(input, "no_direct");
});

test("accepts relay-compatible hosts and the generated port and path limits", () => {
  for (const host of [
    "10.0.1.2", "172.16.1.2", "172.31.1.2", "192.168.1.2", "[fc00::1]", "[fdff::2]",
    "homeassistant", "homeassistant.local",
  ]) {
    for (const [port, size] of [[1, 12], [80, 20], [65535, 256]]) {
      const address = "http://" + host + ":" + port + "/private_A-B_" + "x".repeat(size - 4);
      assert.deepEqual(parseDirect(form(direct(address))), { url: address, port });
    }
  }
});

test("uses Core DNS only for distinct compatible interfaces with one port and path", () => {
  const other = direct("http://[fd00::2]:9584" + path);
  const custom = direct("http://custom.local:9584" + path);
  assert.deepEqual(parseDirect(form(custom, direct(url), direct(url))), { url, port: 9584 });
  for (const lines of [[direct(url), other], [other, custom, direct(url)]]) {
    assert.deepEqual(parseDirect(form(...lines)), {
      url: "http://homeassistant:9584" + path, port: 9584,
    });
  }
});

test("rejects a second port or path even for an unrecognized hostname", () => {
  for (const other of [url.replace("9584", "9585"), url + "a", "http://custom.local:80" + path]) {
    reject(form(direct(url), direct(other)), "ambiguous");
  }
});

test("rejects public, non-LAN, malformed and noncanonical hosts", () => {
  for (const host of [
    "homeassistant.local.example", "localhost", "127.0.0.1", "169.254.169.254", "8.8.8.8",
    "172.15.1.1", "172.32.1.1", "192.169.1.1", "10.1", "10.0.01.1", "10.0.0.256",
    "0x0a000001", "167772161", "[::1]", "[::ffff:10.0.0.1]", "[fe80::2]", "[2001:db8::1]",
    "[fd00:::1]", "[fd00::1%25eth0]", "fd00::1", "user@10.1.1.1", "10.0.0.1@example.org",
  ]) reject(form(direct("http://" + host + ":9584" + path)), "unsupported");
});

test("rejects non-generated routes and invalid ports without exposing the URL", () => {
  for (const address of [
    url.replace("http:", "https:"), url.replace(":9584", ""), url.replace("9584", "0"),
    url.replace("9584", "65536"), url + "?", url + "#", url + "/readonly", url + "\\",
    url.replace(path, "/api/webhook/example"), url.replace(path, "/tmp/.." + path),
    url.replace(path, "/private_" + "a".repeat(11)), url.replace(path, "/private_" + "a".repeat(257)),
  ]) reject(form(direct(address)), "unsupported");
});
