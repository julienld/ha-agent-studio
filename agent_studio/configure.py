# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Prepare the Home Assistant project while the T3 server is stopped."""

import argparse
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
from contextlib import closing
from pathlib import Path

WORKSPACE = Path("/data/workspace")
SERVER = "ha-mcp"
RELAY = {
    "enabled": True,
    "transport": {"type": "http", "url": "http://127.0.0.1:9586/mcp", "headers": []},
}


def active_project(database: Path, workspace: Path) -> str | None:
    # T3 v0.1.18 has no "project list". Read its projection, never write it.
    if not database.exists():
        return None
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as db:
        row = db.execute(
            "SELECT project_id FROM projection_projects "
            "WHERE workspace_root = ? AND deleted_at IS NULL AND archived_at IS NULL",
            (str(workspace),),
        ).fetchone()
    return row[0] if row else None


def ensure_project(home: Path, workspace: Path) -> str:
    database = home / "userdata" / "statev2.sqlite"
    project_id = active_project(database, workspace)
    if project_id:
        return project_id

    # The official offline command also restores an archived workspace.
    keep = ("HOME", "PATH", "LANG", "TERM", "T3CODE_TELEMETRY_ENABLED", "DISABLE_AUTOUPDATER")
    env = {key: os.environ[key] for key in keep if key in os.environ}
    env["T3CODE_HOME"] = str(home)
    subprocess.run(
        ["/usr/local/bin/t3", "project", "add", str(workspace), "--title", "Home Assistant"],
        cwd=workspace,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=True,
        timeout=75,
    )
    project_id = active_project(database, workspace)
    if not project_id:
        raise RuntimeError("T3 did not register the workspace.")
    return project_id


def read_object(pairs: list[tuple]) -> dict:
    # Avoid silently discarding user settings when rewriting duplicate keys.
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate settings key.")
    return result


def update_relay(path: Path, project_id: str, connect: bool) -> None:
    if path.is_symlink():
        raise ValueError("Refusing to replace a settings symlink.")
    settings = json.loads(path.read_bytes(), object_pairs_hook=read_object) if path.exists() else {}
    if not isinstance(settings, dict):
        raise ValueError("Invalid T3 settings.")
    projects = settings.get("projectSettingsOverrides", {})
    if not isinstance(projects, dict):
        raise ValueError("Invalid T3 project overrides.")
    project = projects.get(project_id, {})
    if not isinstance(project, dict) or not isinstance(project.get("mcpServers", {}), dict):
        raise ValueError("Invalid T3 project settings.")
    servers = project.get("mcpServers", {})

    if connect:
        if SERVER in servers:
            if servers[SERVER] != RELAY:
                print("Keeping the existing custom ha-mcp project settings.", file=sys.stderr)
            return
        settings["projectSettingsOverrides"] = projects
        projects[project_id] = project
        project["mcpServers"] = servers
        servers[SERVER] = RELAY
    elif servers.get(SERVER) == RELAY:
        del servers[SERVER]
        if not servers:
            del project["mcpServers"]
        if not project:
            del projects[project_id]
        if not projects:
            del settings["projectSettingsOverrides"]
    else:
        return

    # Create an owner-only file on the same filesystem and replace atomically.
    with tempfile.NamedTemporaryFile(dir=path.parent, delete_on_close=False) as stream:
        stream.write((json.dumps(settings, indent=2, allow_nan=False) + "\n").encode())
        stream.close()
        Path(stream.name).replace(path)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--connect", action="store_true", help="Enable the local HA-MCP relay.")
    args = parser.parse_args()
    home = Path(os.environ.get("T3CODE_HOME", "/data/t3"))
    try:
        project_id = ensure_project(home, WORKSPACE)
    except (OSError, sqlite3.Error, subprocess.SubprocessError, RuntimeError):
        sys.exit("Could not prepare the T3 project. Check the workspace and T3 database.")
    try:
        update_relay(home / "userdata" / "settings.json", project_id, args.connect)
    except (OSError, ValueError):
        sys.exit("Could not update T3 settings. Check settings.json and its permissions.")


if __name__ == "__main__":
    main()
