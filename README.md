# Agent Studio for Home Assistant OS

[Guide de démarrage en français](agent_studio/GUIDE.fr.md)

[![Verify](https://github.com/julienld/ha-agent-studio/actions/workflows/verify.yml/badge.svg)](https://github.com/julienld/ha-agent-studio/actions/workflows/verify.yml)

Run a T3 Code workspace in the Home Assistant sidebar and give it access to your existing [HA-MCP server](https://github.com/homeassistant-ai/ha-mcp). Connect once for the Home Assistant project, then choose a coding agent in T3. No second MCP server, host port or shared configuration folder required.

**Experimental and unofficial.** This project is independent of T3 Tools, Inc., Home Assistant and HA-MCP. Use a test instance. All admins with panel access share the agent accounts and can execute commands inside the app. The providers you use may receive home data.

[![Add this app repository to Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fjulienld%2Fha-agent-studio)

## Try it

1. On **Home Assistant OS** with Core 2026.12.1+ and Supervisor 2026.11+, [open Agent Studio](https://my.home-assistant.io/redirect/supervisor_app/?app=7b22c00b_agent_studio&repository_url=https%3A%2F%2Fgithub.com%2Fjulienld%2Fha-agent-studio). Confirm the repository and install the app. Alternatively add `https://github.com/julienld/ha-agent-studio` under **Settings → Apps → Install app → Repositories**. Starting with 0.1.1, Supervisor pulls the prebuilt image for amd64 or aarch64 from GitHub Container Registry.
2. Start the app and choose **Open Web UI** as a Home Assistant administrator. Select **Find HA-MCP** → **Connect read-only** → **Restart Agent Studio**. This requires a running HA-MCP Server integration with direct local access. You can also open T3 without a connector.
3. Reopen the app. Use **Settings → Providers** to install and sign in to one provider such as Codex CLI. Open a new thread in the **Home Assistant** project and ask it to check a sensor using HA-MCP.

[Setup, provider sign-in, supported addresses and safe removal](agent_studio/DOCS.md) · [Changes](agent_studio/CHANGELOG.md)

## Prototype boundaries

The connector forwards requests to one fixed, generated local HA-MCP address using the stateless HTTP transport. It defaults to the server's `/readonly` route. This scopes that connection only. The agent still has shell and network access. Provider credentials, conversations and Supervisor options can be present in backups. Clearing the URL and restarting removes the managed connection.

The optional setup page runs separately from T3. It uses Home Assistant’s existing admin session to read and dismiss the server options form, then requests confirmation before saving the direct address in Agent Studio. It never reads storage files, asks for an administrator token, changes HA-MCP or enables network access. This depends on the Home Assistant frontend and the HA-MCP 10.0.1 form layout. See the setup guide for the manual fallback. App updates use Home Assistant’s repository mechanism.

## Docker images and updates

[Container registry](https://github.com/julienld/ha-agent-studio/pkgs/container/ha-agent-studio) · [Build and delivery history](https://github.com/julienld/ha-agent-studio/actions/workflows/verify.yml)

```sh
docker pull ghcr.io/julienld/ha-agent-studio:0.1.2
docker run --rm --entrypoint t3 ghcr.io/julienld/ha-agent-studio:0.1.2 --version
```

This is a Home Assistant OS app image. Its web UI requires the Supervisor's admin Ingress session. Publishing a port on a standalone Docker host does not provide that session. The registry exposes versioned tags and `latest`. Home Assistant always uses the specific version in `agent_studio/config.yaml`.

To release a change, update `agent_studio/VERSION` to a higher three-part version and add a changelog entry. For a T3 upgrade, review the upstream release and both SHA-256 values in `agent_studio/t3-release.json`. Leave the published version and image in `config.yaml` alone.

On pull requests and ordinary pushes the workflow tests only. A pending version on this repository's main branch enables delivery. Native workers push the tested images under staging tags. Once both pass, the release job verifies the public multi-platform index, checks the platform labels and source revision, and downloads both images without credentials. It updates `latest` and then commits the new app version and image name on main. A stale run cannot force-push. If the package is private, the owner needs to make it public in GHCR before promotion. To retry the same revision, use **Actions → Verify → Run workflow** on main. Version tags from a different revision are never replaced.

## Development

The [verification workflow](.github/workflows/verify.yml) runs each architecture on a native Linux runner. It exercises a real T3 process, project persistence, a mock MCP temperature sensor and a simulated Supervisor. It does not use real provider accounts or a physical Home Assistant device.

```sh
docker build -t studio:test agent_studio
bash tests/smoke.sh studio:test
(cd tests/ingress-e2e && npm ci && npx playwright install --with-deps chromium-headless-shell)
bash tests/ingress-e2e.sh studio:test
```

## Credits

Adapted from [Marc-Andrew1503's Home Assistant add-on](https://github.com/Marc-Andrew1503/t3-code-for-homeassistant/tree/v0.1.18), particularly its Ingress adaptation and browser tests. The Docker build downloads the [upstream T3 Code release](https://github.com/pingdotgg/t3code/releases/tag/v0.1.18) and verifies the archive before extraction. Providers are installed separately by the user. See [NOTICE](NOTICE) and [LICENSE](LICENSE).
