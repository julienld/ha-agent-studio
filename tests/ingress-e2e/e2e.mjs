// Adapted from Marc-Andrew1503/t3-code-for-homeassistant v0.1.18 (MIT).
// Exercise a fresh profile for each entry point, including HA's iframe.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import http from "node:http";
import { chromium } from "playwright";

const [origin, token] = process.argv.slice(2);
const prefix = `/api/hassio_ingress/${token}`;
const entry = `${origin}${prefix}/`;
const inPrefix = (path) => path === prefix || path.startsWith(`${prefix}/`);
const project = "Home Assistant";
const settings = 'a[href*="settings"], button[aria-label*="ettings"]';

// Keep URLs, response bodies and cookie values out of failure logs.
async function check(description, run) {
  try {
    await run();
  } catch (error) {
    console.error(`FAIL: ${description} (${error.name})`);
    process.exitCode = 1;
    throw error;
  }
  console.log(`PASS: ${description}`);
}

// Probe the same URL with the same session. Only the browser Origin changes.
function upgrade(url, cookie, browserOrigin) {
  const target = new URL(url);
  assert.equal(target.protocol, "ws:");
  assert.equal(target.host, new URL(origin).host);
  target.protocol = "http:";
  return new Promise((resolve, reject) => {
    const request = http.request(target, {
      headers: {
        Cookie: cookie,
        Origin: browserOrigin,
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
        "Sec-WebSocket-Version": "13",
      },
    });
    request.setTimeout(10_000, () => request.destroy(new Error("Upgrade timed out")));
    request.once("error", reject);
    request.once("upgrade", (response, socket) => {
      socket.destroy();
      resolve(response.statusCode);
    });
    request.once("response", (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.end();
  });
}

async function exercise(browser, embedded) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  context.setDefaultTimeout(45_000);
  let leaks = 0;
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol === "http:" && url.origin === origin &&
        !inPrefix(url.pathname) && url.pathname !== "/ha-panel") leaks++;
  });
  const page = await context.newPage();
  let receivedConnector = false;
  let receivedPrivateAddress = false;
  page.on("websocket", (ws) => ws.on("framereceived", ({ payload }) => {
    const message = String(payload);
    if (message.includes("ha-mcp") && message.includes("127.0.0.1:9586/mcp")) receivedConnector = true;
    if (message.includes("private_ingress_fixture")) receivedPrivateAddress = true;
  }));
  const label = embedded ? "iframe" : "direct";
  if (embedded) {
    await page.route(`${origin}/ha-panel`, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<body style="margin:0"><iframe id="panel" src="${prefix}/" style="width:100vw;height:100vh;border:0"></iframe></body>`,
      }));
  }
  const panel = embedded ? page.frameLocator("#panel") : page;
  const frame = () => embedded ? page.frames().find((f) => f !== page.mainFrame()) : page.mainFrame();
  const socket = page.waitForEvent("websocket", {
    predicate: (ws) => inPrefix(new URL(ws.url()).pathname),
  });
  socket.catch(() => {}); // Reported by check() if the socket never opens.

  await check(`${label} panel signs in and shows the workspace`, async () => {
    await page.goto(embedded ? `${origin}/ha-panel` : entry);
    await panel.getByText(project).first().waitFor();
    const authenticated = await frame().evaluate(async () => {
      const response = await fetch("/api/auth/session");
      return (await response.json()).authenticated;
    });
    assert.equal(authenticated, true);
    const cookies = await context.cookies(entry);
    assert(cookies.some((c) => c.name.startsWith("t3_session_") && c.httpOnly && c.path === `${prefix}/`));
    assert(!(await context.cookies(origin)).some((c) => c.name.startsWith("t3_session_")));
  });

  await check(`${label} WebSocket accepts only the panel origin`, async () => {
    const ws = await socket;
    const cookie = (await context.cookies(entry)).map((c) => `${c.name}=${c.value}`).join("; ");
    assert.equal(await upgrade(ws.url(), cookie, origin), 101);
    assert.equal(await upgrade(ws.url(), cookie, "https://other.example"), 403);
  });

  await check(`${label} Settings navigation keeps the prefix`, async () => {
    await panel.locator(settings).first().click();
    await frame().waitForURL((url) => inPrefix(url.pathname) && /\/settings/.test(url.pathname));
  });
  if (!embedded) {
    await check("settings deep link survives reload", async () => {
      await page.reload();
      await panel.getByText(/settings/i).first().waitFor();
      const { pathname } = new URL(page.url());
      assert(inPrefix(pathname) && /\/settings/.test(pathname));
    });
  }
  await context.close();
  await check(`${label} client receives only the local connector`, async () => {
    assert(receivedConnector);
    assert(!receivedPrivateAddress);
  });
  await check(`${label} requests remain under the prefix`, async () => assert.equal(leaks, 0));
}

async function mobile(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  });
  const page = await context.newPage();
  await page.route(`${origin}/ha-panel`, (route) => route.fulfill({
    contentType: "text/html",
    body: `<meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0"><iframe id="phone" src="${entry}settings/providers" style="width:100%;height:100vh;border:0"></iframe></body>`,
  }));
  await check("phone-sized iframe opens the provider sign-in screen", async () => {
    await page.goto(`${origin}/ha-panel`);
    const panel = page.frameLocator("#phone");
    await panel.getByText(/codex/i).filter({visible:true}).first().waitFor();
    const frame = page.frames().find((f) => f !== page.mainFrame());
    assert(inPrefix(new URL(frame.url()).pathname));
  });
  await context.close();
}

// Run in the HA parent document. Only the setup iframe comes from the image.
function mockHomeAssistant({ slug, prefix, address }) {
  const repository = "7b22c00b";
  const url = "https://github.com/julienld/ha-agent-studio";
  const addon = `/addons/${slug}`;
  const flow = "config/config_entries/options/flow";
  const calls = window.setupCalls = {
    total: 0, started: 0, aborted: 0, validated: [], writes: [], verified: false, unexpected: 0,
  };
  let options = { ha_mcp_url: "", read_only: true };
  function unexpected() {
    calls.unexpected++;
    throw new Error("Unexpected Home Assistant call");
  }
  document.querySelector("home-assistant").hass = {
    user: { is_admin: true },
    async callWS({ type, domain, method, endpoint, data }) {
      calls.total++;
      if (type === "config_entries/get" && domain === "ha_mcp_tools") {
        return [{
          domain, title: "HA-MCP Server", unique_id: "ha_mcp_tools-server",
          state: "loaded", supports_options: true, entry_id: "01ABCDEF",
        }];
      }
      if (type !== "supervisor/api") return unexpected();
      if (method === "get" && endpoint === "/store") {
        return { repositories: [{ slug: repository, source: url }] };
      }
      if (method === "get" && endpoint === `${addon}/info`) {
        if (calls.writes.length) calls.verified = true;
        return {
          slug, repository, url, version: "0.1.2", protected: true, ingress: true,
          ingress_url: `${prefix}/`, state: "started", options: { ...options },
        };
      }
      if (method === "post" && endpoint === `${addon}/options/validate`) {
        calls.validated.push(structuredClone(data));
        return { valid: true, pwned: null };
      }
      if (method === "post" && endpoint === `${addon}/options`) {
        if (!calls.validated.length) return unexpected();
        options = structuredClone(data.options);
        calls.writes.push(options);
        return {};
      }
      return unexpected();
    },
    async callApi(method, path, data) {
      calls.total++;
      if (method === "POST" && path === flow && data.handler === "01ABCDEF") {
        calls.started++;
        return {
          type: "form", handler: "01ABCDEF", flow_id: "flow123", step_id: "init",
          description_placeholders: { connect_url: `Connect URLs:\n- ${address} (direct access)` },
        };
      }
      if (method === "DELETE" && path === `${flow}/flow123`) {
        calls.aborted++;
        return {};
      }
      return unexpected();
    },
  };
}

async function setup(browser) {
  const slug = "7b22c00b_agent_studio";
  const parent = `${origin}/app/${slug}`;
  const assets = `${entry}_ingress/setup/`;
  const secret = "private_mocking_fixture";
  const address = `http://192.168.1.12:9584/${secret}`;
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  let leaks = 0;
  await context.routeWebSocket("**/*", (socket) => {
    leaks++;
    return socket.close();
  });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = request.url();
    if (request.method() !== "GET" || (url !== parent && !url.startsWith(assets)) ||
        url.includes(secret) || JSON.stringify(await request.allHeaders()).includes(secret)) {
      leaks++;
      return route.abort();
    }
    if (url === parent) {
      return route.fulfill({ contentType: "text/html", body: "<home-assistant></home-assistant>" });
    }
    return route.continue();
  });
  const panel = page.frameLocator("#setup");
  const calls = () => page.evaluate(() => window.setupCalls);
  async function open(admin) {
    await page.evaluate(({ admin, src }) => new Promise((resolve) => {
      document.querySelector("home-assistant").hass.user.is_admin = admin;
      document.querySelector("#setup")?.remove();
      const iframe = document.createElement("iframe");
      iframe.id = "setup";
      iframe.onload = () => resolve();
      iframe.src = src;
      document.body.append(iframe);
    }), { admin, src: `${assets}index.html` });
  }
  async function expectPrivate() {
    const exposed = await page.evaluate((secret) =>
      [document, document.querySelector("#setup").contentDocument].some((doc) =>
        doc.documentElement.outerHTML.includes(secret) ||
        [...doc.querySelectorAll("input,textarea")].some((field) => field.value.includes(secret))
      ), secret);
    assert(!exposed);
    assert.equal((await calls()).unexpected, 0);
  }
  async function expectState(state) {
    await panel.locator(`#status[data-state="${state}"]`).waitFor();
    await expectPrivate();
  }

  await check("setup waits for admin consent and closes the HA-MCP flow without saving", async () => {
    await page.goto(parent);
    await page.evaluate(mockHomeAssistant, { slug, prefix, address });
    await open(true);
    await panel.locator("#discover").waitFor();
    await expectPrivate();
    assert.equal((await calls()).total, 0);
    await panel.locator("#discover").click();
    await expectState("ready");
    const result = await calls();
    assert.equal(result.started, 1);
    assert.equal(result.aborted, 1);
    assert.equal(result.writes.length, 0);
    assert(await panel.locator("#restart").isHidden());
  });
  await check("setup validates and verifies read-only options before offering restart", async () => {
    await panel.locator("#apply").click();
    await expectState("saved");
    const result = await calls();
    const expected = { ha_mcp_url: address, read_only: true };
    assert.deepEqual(result.validated, [expected]);
    assert.deepEqual(result.writes, [expected]);
    assert(result.verified);
    await panel.locator("#restart").waitFor();
  });
  await check("setup recognizes an existing connection without a second write", async () => {
    await open(true);
    await panel.locator("#discover").click();
    await expectState("connected");
    const result = await calls();
    assert.equal(result.started, result.aborted);
    assert.equal(result.writes.length, 1);
    assert(await panel.locator("#apply").isHidden());
  });
  await check("setup denies non-admins before any HA calls", async () => {
    const before = await calls();
    await open(false);
    if (await panel.locator("#status").getAttribute("data-state") !== "error") {
      await panel.locator("#discover").click();
    }
    await expectState("error");
    assert.equal((await calls()).total, before.total);
  });
  await context.close();
  await check("setup only requests its own static assets", async () => assert.equal(leaks, 0));
}

const browser = await chromium.launch();
try {
  await exercise(browser, false);
  await exercise(browser, true);
  await mobile(browser);
  await setup(browser);
} catch (error) {
  if (!process.exitCode) console.error(`Ingress test failed (${error.name})`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
