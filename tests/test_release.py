# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Check upgrade policy and the exact change presented to Supervisor."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts.release import IMAGE, prepare

CONFIG = 'name: Agent Studio\nversion: "0.1.9"\narch:\n  - amd64\n  - aarch64\n'


class ReleaseTests(unittest.TestCase):
    def test_first_publication_and_repeat(self):
        pending, config = prepare(CONFIG, "0.1.10")
        self.assertTrue(pending)
        self.assertEqual(config, CONFIG.replace('version: "0.1.9"', f'version: "0.1.10"\nimage: "{IMAGE}"'))
        self.assertEqual(prepare(config, "0.1.10"), (False, config))
        self.assertEqual(prepare(config, "0.2.0"), (True, config.replace("0.1.10", "0.2.0")))

    def test_reject_invalid_or_ambiguous_metadata(self):
        for target in ("0.1.8", "0.1.9", "01.2.3", "0.1", "v0.2.0", "0.2.0\nother=true"):
            with self.subTest(target=target), self.assertRaises(ValueError):
                prepare(CONFIG, target)
        for config in ("", CONFIG * 2, CONFIG + "image: another\n"):
            with self.assertRaises(ValueError):
                prepare(config, "0.1.10")


if __name__ == "__main__":
    unittest.main()
