# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Exercise bootstrapping offline, with a stand-in for T3's project command."""

import io
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing, redirect_stderr
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from agent_studio import configure


class ConfigureTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.workspace = root / "workspace"
        self.workspace.mkdir()
        self.home = root / "t3"
        self.state = self.home / "userdata"
        self.state.mkdir(parents=True)
        self.settings = self.state / "settings.json"
        self.database = self.state / "statev2.sqlite"
        self.enterContext(patch.object(configure, "WORKSPACE", self.workspace))
        self.enterContext(patch.dict(os.environ, {
            "HOME": str(root / "home"), "T3CODE_HOME": str(self.home), "SUPERVISOR_TOKEN": "private",
            "T3CODE_TELEMETRY_ENABLED": "false", "DISABLE_AUTOUPDATER": "1",
        }))
        self.cli = self.enterContext(patch.object(subprocess, "run", side_effect=self.add_project))

    def add_project(self, *args, **kwargs):
        with closing(sqlite3.connect(self.database)) as db:
            db.execute(
                "CREATE TABLE IF NOT EXISTS projection_projects "
                "(project_id TEXT, workspace_root TEXT, deleted_at TEXT, archived_at TEXT)"
            )
            db.execute(
                "INSERT INTO projection_projects VALUES ('studio', ?, NULL, NULL)",
                (str(self.workspace),),
            )
            db.commit()

    def boot(self, *flags):
        with patch.object(sys, "argv", ["configure.py", *flags]):
            configure.main()

    def test_boot_creates_project_once_even_without_mcp(self):
        self.boot()
        self.boot()
        self.cli.assert_called_once()
        self.assertEqual(self.cli.call_args.args[0], [
            "/usr/local/bin/t3", "project", "add", str(self.workspace), "--title", "Home Assistant",
        ])
        env = self.cli.call_args.kwargs["env"]
        self.assertNotIn("SUPERVISOR_TOKEN", env)
        self.assertEqual(env["T3CODE_TELEMETRY_ENABLED"], "false")
        self.assertEqual(env["DISABLE_AUTOUPDATER"], "1")
        self.assertFalse(self.settings.exists())

    def test_skip_deleted_archived_and_unrelated_projects(self):
        self.add_project()
        with closing(sqlite3.connect(self.database)) as db:
            db.execute("UPDATE projection_projects SET deleted_at = 'yesterday'")
            db.execute(
                "INSERT INTO projection_projects VALUES ('archived', ?, NULL, 'yesterday')",
                (str(self.workspace),),
            )
            db.execute("INSERT INTO projection_projects VALUES ('other', 'elsewhere', NULL, NULL)")
            db.commit()
        self.boot("--connect")
        self.cli.assert_called_once()
        self.assertEqual(set(json.loads(self.settings.read_text())["projectSettingsOverrides"]), {"studio"})

    def test_connection_is_project_only_and_reversible(self):
        original = {
            "mcpServers": {"global": {"enabled": False}},
            "projectSettingsOverrides": {
                "studio": {"autoPull": False, "mcpServers": {"other": {"enabled": False}}},
                "elsewhere": {"mcpServers": {"ha-mcp": configure.RELAY}},
            },
            "unknown": [1, "future field"],
        }
        self.settings.write_text(json.dumps(original))
        self.boot("--connect")
        overrides = json.loads(self.settings.read_text())["projectSettingsOverrides"]
        self.assertEqual(overrides["studio"]["mcpServers"]["ha-mcp"], {
            "enabled": True,
            "transport": {"type": "http", "url": "http://127.0.0.1:9586/mcp", "headers": []},
        })
        with patch.object(Path, "replace", side_effect=AssertionError("unexpected rewrite")):
            self.boot("--connect")
        self.boot()
        self.assertEqual(json.loads(self.settings.read_text()), original)
        self.cli.assert_called_once()

    def test_cleanup_removes_only_new_containers(self):
        self.boot("--connect")
        self.boot()
        self.assertEqual(json.loads(self.settings.read_text()), {})

    def test_custom_server_is_preserved_without_logging_its_url(self):
        custom = {"transport": {"type": "http", "url": "https://example.test/private"}}
        original = json.dumps({"projectSettingsOverrides": {"studio": {"mcpServers": {"ha-mcp": custom}}}})
        self.settings.write_text(original)
        with redirect_stderr(io.StringIO()) as log:
            self.boot("--connect")
            self.boot()
        self.assertNotIn("private", log.getvalue())
        self.assertEqual(self.settings.read_text(), original)

    def test_bad_settings_are_not_overwritten_or_logged(self):
        for raw in ('{"private"', '{"x":1,"x":2}', '[]', '{"projectSettingsOverrides":{"studio":null}}'):
            with self.subTest(raw=raw):
                self.settings.write_text(raw)
                with self.assertRaises(SystemExit) as error:
                    self.boot("--connect")
                self.assertNotIn("private", str(error.exception))
                self.assertEqual(self.settings.read_text(), raw)

    def test_project_failure_never_hands_out_a_global_relay(self):
        self.cli.side_effect = subprocess.CalledProcessError(1, ["t3"], stderr=b"private")
        with self.assertRaises(SystemExit) as error:
            self.boot("--connect")
        self.assertNotIn("private", str(error.exception))
        self.assertFalse(self.settings.exists())

    def test_replace_failure_leaves_original_and_no_temp_file(self):
        self.settings.write_text("{}")
        with patch.object(Path, "replace", side_effect=PermissionError), self.assertRaises(SystemExit):
            self.boot("--connect")
        self.assertEqual(self.settings.read_text(), "{}")
        self.assertEqual(set(self.state.iterdir()), {self.database, self.settings})


if __name__ == "__main__":
    unittest.main()
