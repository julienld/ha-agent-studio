// Runs only on the setup page, never in the T3 client or an agent process.
import { parseDirect } from "./parse.mjs";

const REPO = "7b22c00b";
const SOURCE = "https://github.com/julienld/ha-agent-studio";
export const SLUG = REPO + "_agent_studio";
const APP = "/addons/" + SLUG;
const FLOW = "config/config_entries/options/flow";
const DOMAIN = "ha_mcp_tools";
const requireThat = (ok, reason) => { if (!ok) throw new Error(reason); };

async function request(hass, spec, reason) {
  try {
    const result = await hass.callWS(spec);
    requireThat(result?.result !== "error", reason);
    return result;
  } catch {
    // API errors can echo passwords. Never propagate their text or body.
    throw new Error(reason);
  }
}

async function current(hass, prefix) {
  requireThat(hass?.user?.is_admin === true, "admin");
  const app = await request(hass, {
    type: "supervisor/api", method: "get", endpoint: APP + "/info",
  }, "app");
  const ingress = (app?.ingress_entry || app?.ingress_url || "").replace(/\/$/, "");
  requireThat(app?.slug === SLUG && app.repository === REPO && app.url === SOURCE &&
    app.ingress && app.protected && app.state === "started" &&
    /^\/api\/hassio_ingress\/[A-Za-z0-9_-]+$/.test(prefix) && ingress === prefix, "app");
  requireThat(typeof app.options?.read_only === "boolean" &&
    typeof (app.options.ha_mcp_url ?? "") === "string", "app");
  return app.options;
}

async function discover(hass) {
  const entries = await request(hass, { type: "config_entries/get", domain: DOMAIN }, "server");
  const candidates = entries.filter(e => e.domain === DOMAIN && e.state === "loaded" &&
    e.supports_options && !e.disabled_by && typeof e.entry_id === "string");
  requireThat(candidates.length > 0 && candidates.length <= 2, "server");
  // Titles can be renamed. Identify the server by its form, not by display name.
  let target;
  for (const entry of candidates) {
    let form;
    try {
      form = await hass.callApi("POST", FLOW, { handler: entry.entry_id });
    } catch {
      throw new Error("form");
    }
    requireThat(typeof form?.flow_id === "string" && /^[a-zA-Z0-9_-]+$/.test(form.flow_id), "form");
    try {
      requireThat(form.handler === entry.entry_id, "form");
      if (form.type !== "form" || form.step_id !== "init" ||
          typeof form.description_placeholders?.connect_url !== "string") continue;
      requireThat(!target, "ambiguous");
      target = parseDirect(form);
    } finally {
      // Never submit a form or change HA-MCP itself.
      try { await hass.callApi("DELETE", FLOW + "/" + form.flow_id); }
      catch { throw new Error("cleanup"); }
    }
  }
  requireThat(target, "server");
  return target;
}

function sameOptions(a, b) {
  return Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(key => Object.hasOwn(b, key) && JSON.stringify(a[key]) === JSON.stringify(b[key]));
}

// Return a short-lived capability, not the credential. No writes during inspection.
export async function inspect(hass, prefix) {
  const before = await current(hass, prefix);
  const store = await request(hass, {
    type: "supervisor/api", method: "get", endpoint: "/store",
  }, "repository");
  requireThat(store?.repositories?.some(repo => repo.slug === REPO && repo.source === SOURCE), "repository");
  const { url, port } = await discover(hass);
  const existing = before.ha_mcp_url || "";
  requireThat(!existing || existing === url || existing === url + "/readonly", "conflict");
  if (existing && (before.read_only || existing.endsWith("/readonly"))) {
    return { port, connected: true };
  }

  const expires = Date.now() + 120_000;
  let used = false;
  return {
    port, connected: false,
    async apply() {
      requireThat(!used && Date.now() < expires, "expired");
      used = true;
      const options = { ...before, ha_mcp_url: existing || url, read_only: true };
      const validation = await request(hass, {
        type: "supervisor/api", method: "post", endpoint: APP + "/options/validate", data: options,
      }, "invalid");
      requireThat(validation?.valid === true && !validation.pwned, "invalid");
      requireThat(sameOptions(await current(hass, prefix), before), "changed");
      try {
        await request(hass, {
          type: "supervisor/api", method: "post", endpoint: APP + "/options", data: { options },
        }, "save");
      } catch {
        // A timeout can follow a successful write. Re-read once, never retry a write.
      }
      requireThat(sameOptions(await current(hass, prefix), options), "save");
    },
  };
}

export async function restart(hass, prefix) {
  const options = await current(hass, prefix);
  requireThat(options.read_only && options.ha_mcp_url, "changed");
  await request(hass, {
    type: "supervisor/api", method: "post", endpoint: APP + "/restart", timeout: null,
  }, "restart");
}
