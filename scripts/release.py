# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Render the Home Assistant metadata only after publication is verified."""

import argparse
import re
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "agent_studio"
IMAGE = "ghcr.io/julienld/ha-agent-studio"
VERSION = r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)"


def prepare(config: str, target: str) -> tuple[bool, str]:
    """Only manage two top-level keys. Fail on unexpected YAML instead of guessing."""
    if not re.fullmatch(VERSION, target):
        raise ValueError("VERSION must be a stable major.minor.patch number")
    versions = re.findall(r"^version:.*$", config, re.M)
    images = re.findall(r"^image:.*$", config, re.M)
    if len(versions) != 1 or not (match := re.fullmatch(rf'version: "({VERSION})"', versions[0])):
        raise ValueError('Expected exactly one version: "x.y.z"')
    if images not in ([], [f'image: "{IMAGE}"']):
        raise ValueError("Unexpected image declaration")
    current = match.group(1)
    if tuple(map(int, target.split("."))) < tuple(map(int, current.split("."))):
        raise ValueError("Bump VERSION, never overwrite a published version")
    if current == target:
        if not images:
            raise ValueError("First prebuilt image needs a version bump")
        return False, config
    replacement = f'version: "{target}"'
    if not images:
        replacement += f'\nimage: "{IMAGE}"'
    return True, re.sub(r"^version:.*$", replacement, config, flags=re.M)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--render", action="store_true", help="Write config.yaml in this checkout")
    args = parser.parse_args()
    version = (APP / "VERSION").read_text(encoding="ascii").strip()
    path = APP / "config.yaml"
    pending, rendered = prepare(path.read_text(encoding="utf-8"), version)
    if args.render and pending:
        path.write_text(rendered, encoding="utf-8", newline="\n")
    print(f"version={version}")
    print("pending=" + str(pending).lower())


if __name__ == "__main__":
    main()
