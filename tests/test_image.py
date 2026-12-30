# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Exercise the anonymous registry check without contacting GHCR."""

import hashlib
import io
import json
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts import check_image


class ImageTests(unittest.TestCase):
    def setUp(self):
        self.documents = {check_image.TOKEN_URL: b'{"token": "fixture"}'}
        self.enterContext(patch.object(check_image, "urlopen", side_effect=self.download))

    def download(self, request, timeout):
        self.assertLessEqual(timeout, 10)
        if request.full_url != check_image.TOKEN_URL:
            self.assertEqual(request.get_header("Authorization"), "Bearer fixture")
            self.assertNotIn("Authorization", request.headers)
        return io.BytesIO(self.documents[request.full_url])

    def store(self, kind, document):
        body = json.dumps(document).encode()
        digest = "sha256:" + hashlib.sha256(body).hexdigest()
        self.documents[f"{check_image.REGISTRY}/{kind}/{digest}"] = body
        return {"digest": digest}

    def image(self, *, arm_arch="arm64", arm_label="aarch64", copies=1):
        manifests = [{"platform": {"os": "unknown", "architecture": "unknown"}}]
        for arch, label in (("amd64", "amd64"), ("arm64", arm_label)):
            config = self.store("blobs", {
                "os": "linux",
                "architecture": arm_arch if arch == "arm64" else arch,
                "config": {"Labels": {
                    "io.hass.arch": label,
                    "io.hass.version": "0.1.1",
                    "org.opencontainers.image.revision": "abc",
                }},
            })
            manifest = self.store("manifests", {"config": config})
            manifest["platform"] = {"os": "linux", "architecture": arch}
            manifests.extend([manifest] * (copies if arch == "arm64" else 1))
        digest = self.store("manifests", {"manifests": manifests})["digest"]
        base = f"{check_image.REGISTRY}/manifests"
        self.documents[f"{base}/latest"] = self.documents[f"{base}/{digest}"]
        return digest

    def test_tag_and_digest_ignore_attestation(self):
        digest = self.image()
        self.assertEqual(check_image.verify("latest", "abc", "0.1.1"), digest)
        self.assertEqual(check_image.verify(digest), digest)

    def test_missing_or_duplicate_platform(self):
        for count in (0, 2):
            self.image(copies=count)
            with self.assertRaisesRegex(check_image.ImageError, "linux/arm64"):
                check_image.verify("latest")

    def test_platform_must_match_config_and_home_assistant(self):
        self.image(arm_arch="amd64")
        with self.assertRaisesRegex(check_image.ImageError, "wrong image config"):
            check_image.verify("latest")
        self.image(arm_label="arm64")
        with self.assertRaisesRegex(check_image.ImageError, "io.hass.arch"):
            check_image.verify("latest")

    def test_release_labels(self):
        self.image()
        with self.assertRaisesRegex(check_image.ImageError, "version"):
            check_image.verify("latest", version="0.1.2")
        with self.assertRaisesRegex(check_image.ImageError, "revision"):
            check_image.verify("latest", revision="def")

    def test_modified_blob(self):
        self.image()
        blob = next(url for url in self.documents if "/blobs/" in url)
        self.documents[blob] += b" "
        with self.assertRaisesRegex(check_image.ImageError, "digest mismatch"):
            check_image.verify("latest")

    def test_errors_do_not_print_signed_urls_or_token(self):
        error = HTTPError("https://example.invalid/?signature=hidden", 403, "fixture", {}, None)
        with patch.object(check_image, "urlopen", side_effect=error), \
                patch.object(sys, "argv", ["check_image.py", "latest"]), \
                redirect_stderr(io.StringIO()) as stderr, redirect_stdout(io.StringIO()) as stdout:
            self.assertEqual(check_image.main(), 1)
        self.assertEqual(stdout.getvalue(), "")
        self.assertEqual(stderr.getvalue(), "anonymous pull failed (HTTP 403)\n")


if __name__ == "__main__":
    unittest.main()
