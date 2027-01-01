// HA-MCP 10.0.1's build_connect_urls emits this suffix even on translated forms.
const DIRECT = /^- (.+) \(direct access\)$/;
const ENDPOINT = /^http:\/\/([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\]):([1-9]\d{0,4})(\/private_[A-Za-z0-9_-]{12,256})$/;

// Match relay.py's host policy. A custom hostname can precede the LAN addresses.
function localHost(host) {
  if (host === "homeassistant" || host === "homeassistant.local") return host;
  if (host.startsWith("[")) {
    try {
      const address = new URL("http://" + host).hostname;
      return /^\[f[cd][0-9a-f]{2}:/.test(address) ? address : null;
    } catch {
      throw new Error("unsupported");
    }
  }

  // Require four decimal octets before any browser URL normalization.
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every(p => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255)) {
    return null;
  }
  const [a, b] = parts.map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    ? host : null;
}

export function parseDirect(form) {
  const hint = form?.description_placeholders?.connect_url;
  if (typeof hint !== "string") throw new Error("no_direct");

  const hosts = new Set();
  let port, path;
  for (const line of hint.split(/\r?\n/)) {
    const candidate = DIRECT.exec(line)?.[1];
    if (!candidate || candidate.startsWith("http://<home-assistant-ip>:")) continue;

    const match = ENDPOINT.exec(candidate);
    if (!match || Number(match[2]) > 65535) throw new Error("unsupported");
    const [, host, rawPort, route] = match;
    if (port !== undefined && (port !== Number(rawPort) || path !== route)) {
      throw new Error("ambiguous");
    }
    port = Number(rawPort);
    path = route;
    const local = localHost(host.toLowerCase());
    if (local) hosts.add(local);
  }
  if (!port) throw new Error("no_direct");
  if (!hosts.size) throw new Error("unsupported");

  // Multiple interfaces advertise the same service. Use Core's private DNS alias.
  const host = hosts.size === 1 ? hosts.values().next().value : "homeassistant";
  return { url: "http://" + host + ":" + port + path, port };
}
