import importlib.util
from pathlib import Path
import shutil
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("allai_version", ROOT / "scripts/version.py")
version = importlib.util.module_from_spec(spec)
spec.loader.exec_module(version)


class ReleaseVersionTests(unittest.TestCase):
    def test_semver_and_tag_validation(self):
        for value in ["0.1.0", "1.2.3-beta.1", "1.2.3+build.4"]:
            self.assertEqual(version.validate(value), value)
        for value in ["v1.2.3", "01.2.3", "1.2", "1.2.3-beta..1", "1.2.3-01"]:
            with self.assertRaises(ValueError):
                version.validate(value)
        with self.assertRaises(ValueError):
            version.check(tag="v9.9.9")

    def test_bump_updates_core_extension_and_lockfiles_together(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ["VERSION", "internal/core/server.go", *version.PACKAGES]:
                target = root / name
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(ROOT / name, target)
            self.assertEqual(version.set_version("0.2.0", root), "0.2.0")
            self.assertEqual(version.check(root, "v0.2.0"), "0.2.0")
            (root / "VERSION").write_text("0.3.0\n")
            with self.assertRaises(ValueError):
                version.check(root)

    def test_release_requires_changelog_entry(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ["VERSION", "internal/core/server.go", *version.PACKAGES]:
                target = root / name
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(ROOT / name, target)
            (root / "CHANGELOG.md").write_text(
                f"# Changelog\n\n## [{version.current(root)}] - 2026-11-26\n"
                "current-release-marker\n\n## [0.0.0]\nold-release-marker\n"
            )
            self.assertEqual(version.release_notes(root), "current-release-marker")
            (root / "CHANGELOG.md").write_text("# Changelog\n")
            with self.assertRaises(ValueError):
                version.release_notes(root)


if __name__ == "__main__":
    unittest.main()
