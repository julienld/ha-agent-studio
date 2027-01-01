# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Keep the agent workspace, the connector and Ingress separate."""

import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

DATA = Path("/data")
APP = Path("/opt/studio")
BASE = {"PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
        "LANG": "C.UTF-8", "TERM": "xterm-256color", "HOME": "/root"}
STUDIO = {**BASE, "HOME": "/data/home", "T3CODE_HOME": "/data/t3",
          "PATH": "/data/home/.local/bin:" + BASE["PATH"],
          "T3CODE_TELEMETRY_ENABLED": "false", "DISABLE_AUTOUPDATER": "1"}


def unprivileged(name, *command):
    return ["/usr/bin/setpriv", "--no-new-privs", "--reuid", name, "--regid", name,
            "--init-groups", *command]


def prepare():
    # /data itself and options.json must not be writable by the agent.
    DATA.mkdir(exist_ok=True)
    os.chown(DATA, 0, 0)
    DATA.chmod(0o711)
    options = DATA / "options.json"
    values = {}
    if options.exists():
        if not options.is_file() or options.is_symlink():
            sys.exit("Expected a regular options file.")
        os.chown(options, 0, 0)
        options.chmod(0o600)
        values = json.loads(options.read_text(encoding="utf-8"))
    url = values.get("ha_mcp_url", "")
    read_only = values.get("read_only", True)
    if not isinstance(url, str) or type(read_only) is not bool:
        sys.exit("Invalid HA-MCP options.")
    for folder in ("home", "workspace", "t3"):
        target = DATA / folder
        if target.is_symlink():
            sys.exit("Unexpected data directory.")
        subprocess.run(["/usr/bin/install", "-d", "-o", "studio", "-g", "studio",
                        "-m", "0700", target], env=BASE, check=True)
    return {"ha_mcp_url": url.strip(), "read_only": read_only}


def supervise():
    children = {}
    stopping = False

    def stop(*_):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    options = prepare()
    connected = bool(options["ha_mcp_url"])
    try:
        if connected:
            # Send the destination through a private pipe, never argv or the agent's environment.
            relay = subprocess.Popen(
                unprivileged("relay", "python3", "-I", APP / "relay.py"), env=BASE,
                stdin=subprocess.PIPE, start_new_session=True)
            children["HA-MCP relay"] = relay
            relay.stdin.write(json.dumps(options).encode())
            relay.stdin.close()
        configure = unprivileged("studio", "python3", "-I", APP / "configure.py")
        if connected:
            configure.append("--connect")
        subprocess.run(configure, cwd=DATA / "workspace", env=STUDIO,
                       check=True, timeout=90, umask=0o077)
        if stopping:
            return
        print("Starting Agent Studio. HA-MCP:", "disconnected" if not connected else
              "read-only" if options["read_only"] or options["ha_mcp_url"].rstrip("/").endswith("/readonly")
              else "changes allowed")
        # Headless startup prints a pairing token and QR. Keep them out of Supervisor logs.
        children["T3"] = subprocess.Popen(
            unprivileged("studio", "/usr/local/bin/t3", "serve", "--host", "127.0.0.1", "--port", "3773",
                         "--no-browser", "--log-level", "warn"),
            cwd=DATA / "workspace", env=STUDIO, umask=0o077, stdout=subprocess.DEVNULL,
            stderr=subprocess.STDOUT, start_new_session=True)
        children["Ingress"] = subprocess.Popen(
            ["/bin/bash", APP / "ingress/run.sh"],
            env={**BASE, "STUDIO_SETUP": "0" if connected else "1"}, start_new_session=True)
        while not stopping:
            for name, process in children.items():
                if process.poll() is not None:
                    sys.exit(f"{name} stopped unexpectedly (exit {process.returncode}).")
            time.sleep(0.4)
    finally:
        for process in reversed(list(children.values())):
            try:
                os.killpg(process.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
        deadline = time.monotonic() + 6
        for process in children.values():
            try:
                process.wait(timeout=max(0, deadline - time.monotonic()))
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait()


if __name__ == "__main__":
    supervise()
