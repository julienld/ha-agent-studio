# Agent Studio

This experimental app runs an unofficial T3 Code workspace inside Home Assistant OS. It is independent of T3 Tools, Inc., Home Assistant and the HA-MCP project. Try it on a test system first. Keep Protection mode on.

## First run

1. Install the app. Home Assistant builds it on your device and fetches a pinned T3 release. Allow several minutes and enough space for the build, the workspace and the agent you choose.
2. To connect an existing [HA-MCP integration](https://github.com/homeassistant-ai/ha-mcp/blob/v10.0.1/docs/in-process-server.md), open **Settings → Devices & services → HA-MCP Server → Configure**. The server entry is required. File & YAML Tools alone cannot serve MCP.
3. If local network access is already enabled, copy the **direct access** address. Enabling it exposes the listener on your LAN, so only do this on a trusted network. Prefer a separate test server. The generated URL is a credential. Never paste it in chat, an issue, a screenshot or a log.
4. Under **Agent Studio → Configuration**, paste it into **HA-MCP direct URL**. Leave **Use the read-only endpoint** on. Save and start the app. Restart after any change. A blank URL starts T3 without the connector.
5. **Open Web UI** as an administrator. Under **Settings → Providers**, choose the local environment and install one agent. Sign in on the provider's site. No T3 Connect account or separate T3 pairing URL is needed for the sidebar.
6. Select **Home Assistant** under **Settings → Tools**. Check that `ha-mcp` points to `http://127.0.0.1:9586/mcp`. Start a new thread in that project. Ask it to use HA-MCP to read a known sensor and compare the value in Home Assistant.

### Provider sign-in

- [Codex CLI](https://github.com/pingdotgg/t3code/blob/v0.1.18/docs/user/providers-codex.md) can show a device code. Your ChatGPT account or organization must allow device sign-in.
- [Claude Code](https://github.com/pingdotgg/t3code/blob/v0.1.18/docs/user/providers-claude.md) can ask you to paste a temporary code from Anthropic back into T3.
- [Antigravity](https://github.com/pingdotgg/t3code/blob/v0.1.18/docs/user/providers-antigravity.md) uses Google sign-in. Paste the temporary code or final URL in its sign-in field. The managed runtime needs at least 1.25 GiB of free space.

Provider software is installed on demand. Provider availability, terms, account limits and usage charges apply. Use the provider's own sign-in controls. If your phone's embedded browser blocks sign-in, open the provider link in your regular browser.

## Access and limits

- Supported target: the generated direct HTTP address on a trusted private IPv4 or unique-local IPv6 network, or host `homeassistant` / `homeassistant.local`, with an explicit port and a generated `/private_…` path. The normal integration port is 9584. Keep the correct port if you changed it. Loopback, public hosts, webhook URLs, custom paths, OAuth and HTTPS targets are outside this prototype.
- The URL travels unencrypted within the local network. It is stored in Supervisor options, which can be present in backups. Masking the field does not encrypt it. Use only a trusted system. No URL discovery or log scraping. A separate process forwards stateless MCP requests to one fixed endpoint. It will not follow redirects.
- Read-only uses HA-MCP's `/readonly` path. Keep it on. This limits tool calls through this connector, not shell access, other connections, or the agent's ability to contact the network. Switching it off uses the server account's privileges. A URL that already ends in `/readonly` stays read-only.
- Admins share a workspace, conversation history and signed-in provider accounts. Anyone with access to this panel can run commands in the app. The selected provider can receive home data. Do not put personal credentials in the workspace. No Home Assistant configuration or share directory is mounted. The app requests no Core or Supervisor API access.
- Data persists in `/data/home`, `/data/t3` and `/data/workspace`. Back up securely before changes. Clearing the option and restarting stops the connector and removes the unchanged managed entry. Existing custom entries are preserved. Revoke provider sessions before removal. If the address leaks, rotate it in HA-MCP and update every affected client.

## Troubleshooting

A missing panel can indicate an old Supervisor or a non-admin session. Use Home Assistant OS with Core 2026.12.1+ and Supervisor 2026.11+. Check app logs for startup errors. A failed tool call can mean an outdated address, disabled HA-MCP access, a firewall or a provider that needs a fresh thread. Check the server and restart the app. The connector does not verify reachability until a client connects. Do not post sensitive details in bug reports.
