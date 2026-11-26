"""Read, check or update release versions without external Python dependencies."""
import argparse
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parent.parent
SEMVER = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?")
PACKAGES = ["package.json", "package-lock.json", "vscode-extension/package.json", "vscode-extension/package-lock.json"]
GO_VERSION = re.compile(r'const Version = "([^"]+)"')


def validate(value):
    match = SEMVER.fullmatch(value)
    if not match:
        raise ValueError("版本需要使用 SemVer，例如 0.2.0 或 0.2.0-beta.1")
    for part in (match[4] or "").split("."):
        if match[4] and (not part or (part.isdigit() and len(part) > 1 and part.startswith("0"))):
            raise ValueError("预发布版本标识无效")
    if match[5] and any(not part for part in match[5].split(".")):
        raise ValueError("构建标识无效")
    return value


def current(root=ROOT):
    return validate((root / "VERSION").read_text().strip())


def check(root=ROOT, tag=None):
    version = current(root)
    source = (root / "internal/core/server.go").read_text()
    match = GO_VERSION.search(source)
    if not match or match[1] != version:
        raise ValueError("Go 核心版本与 VERSION 不一致")
    for name in PACKAGES:
        data = json.loads((root / name).read_text())
        if data.get("version") != version:
            raise ValueError(f"{name} 版本与 VERSION 不一致")
        if name.endswith("lock.json") and data.get("packages", {}).get("", {}).get("version") != version:
            raise ValueError(f"{name} 根包版本不一致")
    if tag is not None and tag != "v" + version:
        raise ValueError(f"标签必须与 VERSION 一致：v{version}")
    return version


def set_version(version, root=ROOT):
    validate(version)
    check(root)
    # Prepare every file before writing, so missing or invalid inputs leave files intact.
    source = (root / "internal/core/server.go").read_text()
    writes = {root / "VERSION": version + "\n", root / "internal/core/server.go": GO_VERSION.sub(f'const Version = "{version}"', source, count=1)}
    for name in PACKAGES:
        data = json.loads((root / name).read_text())
        data["version"] = version
        if name.endswith("lock.json"):
            data["packages"][""]["version"] = version
        writes[root / name] = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    for path, text in writes.items():
        path.write_text(text)
    return check(root)


def release_notes(root=ROOT):
    version = check(root)
    text = (root / "CHANGELOG.md").read_text()
    match = re.search(r"^## \[" + re.escape(version) + r"\][^\n]*\n(.*?)(?=^## |\Z)", text, re.M | re.S)
    if not match or not match[1].strip():
        raise ValueError(f"CHANGELOG.md 缺少 {version} 的更新记录")
    return match[1].strip()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["show", "check", "set", "notes"], default="show", nargs="?")
    parser.add_argument("version", nargs="?")
    parser.add_argument("--tag")
    args = parser.parse_args()
    if args.command == "set":
        if not args.version:
            parser.error("set 需要版本号")
        print(set_version(args.version))
    elif args.command == "check":
        print(check(tag=args.tag))
    elif args.command == "notes":
        print(release_notes())
    else:
        print(current())


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError) as error:
        print(f"版本检查失败：{error}", file=sys.stderr)
        sys.exit(1)
