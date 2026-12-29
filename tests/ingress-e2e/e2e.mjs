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
  await check(`${label} requests remain under the prefix`, async () => assert.equal(leaks, 0));
}

const browser = await chromium.launch();
try {
  await exercise(browser, false);
  await exercise(browser, true);
} catch (error) {
  if (!process.exitCode) console.error(`Ingress test failed (${error.name})`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
