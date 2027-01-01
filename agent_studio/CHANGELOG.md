# Changelog

## 0.1.2

- Find the HA-MCP Server direct address from Home Assistant’s admin interface.
- Save the read-only connection after confirmation, preserving other settings.
- Keep the manual URL fallback and require a separate click to restart the app.

## 0.1.1

- Download the prebuilt Agent Studio image on both amd64 and aarch64.
- Verify each native image and public registry access before offering an update.
- Keep T3 Code 0.1.18, the workspace layout and the HA-MCP options unchanged.

## 0.1.0

- First experimental release for Home Assistant OS on amd64 and aarch64.
- Opens the upstream T3 Code 0.1.18 web client through admin-only Ingress.
- Adds an isolated workspace and optional project-scoped HA-MCP connection.
- Defaults to the read-only endpoint. No host ports or shared directories.
