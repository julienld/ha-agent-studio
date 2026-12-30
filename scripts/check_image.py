# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Verify a public Agent Studio image by tag or digest and print its index digest."""

import argparse
import hashlib
import json
import re
import sys
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.request import Request, urlopen

REPOSITORY = "julienld/ha-agent-studio"
REGISTRY = f"https://ghcr.io/v2/{REPOSITORY}"
TOKEN_URL = f"https://ghcr.io/token?service=ghcr.io&scope=repository:{REPOSITORY}:pull"
ACCEPT = ", ".join((
    "application/vnd.oci.image.index.v1+json",
    "application/vnd.docker.distribution.manifest.list.v2+json",
    "application/vnd.oci.image.manifest.v1+json",
    "application/vnd.docker.distribution.manifest.v2+json",
))
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
ARCHES = {"amd64": "amd64", "arm64": "aarch64"}


class ImageError(Exception):
    pass


def fetch(url, token=None, expected=None):
    request = Request(url)
    if token:
        # Blob downloads redirect to signed storage URLs. Keep the token on GHCR.
        request.add_unredirected_header("Authorization", f"Bearer {token}")
        if "/manifests/" in url:
            request.add_header("Accept", ACCEPT)
    with urlopen(request, timeout=10) as response:
        body = response.read(4 * 1024 * 1024 + 1)
    if len(body) > 4 * 1024 * 1024:
        raise ImageError("oversized registry document")
    digest = "sha256:" + hashlib.sha256(body).hexdigest()
    if expected and digest != expected:
        raise ImageError("registry digest mismatch")
    return json.loads(body), digest


def child(kind, descriptor, token):
    digest = descriptor["digest"]
    if not DIGEST.fullmatch(digest):
        raise ImageError("invalid descriptor digest")
    return fetch(f"{REGISTRY}/{kind}/{digest}", token, digest)[0]


def verify(reference, revision=None, version=None):
    expected = reference if DIGEST.fullmatch(reference) else None
    if not expected and not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}", reference):
        raise ImageError("expected an image tag or sha256 digest")
    auth, _ = fetch(TOKEN_URL)
    token = auth["token"]
    if not isinstance(token, str) or not token:
        raise ImageError("anonymous pull token unavailable")
    index, digest = fetch(f"{REGISTRY}/manifests/{reference}", token, expected)
    for arch, hass_arch in ARCHES.items():
        matches = [
            item for item in index["manifests"]
            if item.get("platform", {}).get("os") == "linux"
            and item["platform"].get("architecture") == arch
        ]
        if len(matches) != 1:
            raise ImageError(f"expected exactly one linux/{arch} manifest")
        manifest = child("manifests", matches[0], token)
        config = child("blobs", manifest["config"], token)
        if config["os"] != "linux" or config["architecture"] != arch:
            raise ImageError(f"wrong image config for linux/{arch}")
        labels = config["config"]["Labels"]
        required = {"io.hass.arch": hass_arch}
        if version is not None:
            required["io.hass.version"] = version
        if revision is not None:
            required["org.opencontainers.image.revision"] = revision
        for key, value in required.items():
            if labels.get(key) != value:
                raise ImageError(f"wrong or missing {key} on linux/{arch}")
    return digest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", metavar="TAG_OR_DIGEST")
    parser.add_argument("--revision")
    parser.add_argument("--version")
    args = parser.parse_args()
    try:
        print(verify(args.reference, args.revision, args.version))
        return 0
    except HTTPError as exc:
        exc.close()
        error = f"anonymous pull failed (HTTP {exc.code})"
    except (OSError, HTTPException):
        error = "registry connection failed"
    except (KeyError, TypeError, AttributeError, ValueError):
        error = "invalid registry response"
    except ImageError as exc:
        error = str(exc)
    print(error, file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
