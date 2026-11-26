"""Package prebuilt platform binaries with the user guide, without account data."""
from pathlib import Path
import hashlib
import tarfile
import zipfile

root = Path(__file__).resolve().parent.parent
dist = root / "dist"
for binary in sorted(dist.glob("allai-*-*")):
    if binary.suffix not in ("", ".exe") or not binary.is_file():
        continue
    if "linux" not in binary.name and "windows" not in binary.name:
        continue
    files = [(binary, "allai.exe" if binary.suffix == ".exe" else "allai"),
             (root / "README.md", "README.md"), (root / "LICENSE", "LICENSE"),
             (root / "VERSION", "VERSION"), (root / "CHANGELOG.md", "CHANGELOG.md")]
    files.extend((p, p.relative_to(root).as_posix()) for p in sorted((root / "docs").rglob("*")) if p.is_file() and p.suffix in (".md", ".json", ".png"))
    files.extend((p, "licenses/" + p.name) for p in sorted((root / "third-party-licenses").iterdir()) if p.is_file())
    if binary.suffix == ".exe":
        with zipfile.ZipFile(dist / (binary.stem + ".zip"), "w", zipfile.ZIP_DEFLATED) as archive:
            for source, name in files:
                archive.write(source, name)
    else:
        with tarfile.open(dist / (binary.name + ".tar.gz"), "w:gz") as archive:
            for source, name in files:
                archive.add(source, arcname=name)
version = (root / "VERSION").read_text().strip()
current_names = {"allai", f"allai-workbench-{version}.vsix"}
for platform in ("linux-amd64", "linux-arm64", "windows-amd64", "windows-arm64"):
    is_windows = platform.startswith("windows")
    current_names.add(f"allai-{platform}" + (".exe" if is_windows else ""))
    current_names.add(f"allai-{platform}" + (".zip" if is_windows else ".tar.gz"))
artifacts = [p for p in sorted(dist.iterdir()) if p.is_file() and p.name in current_names]
(dist / "SHA256SUMS").write_text("".join(f"{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n" for p in artifacts))
