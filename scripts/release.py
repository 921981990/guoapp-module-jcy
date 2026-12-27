#!/usr/bin/env python3
"""Package a module release: bump version, rebuild manifest hosts, zip, SHA.

Usage:
  python3 scripts/release.py            # patch bump (1.0.4 -> 1.0.5)
  python3 scripts/release.py --version 1.1.0
  python3 scripts/release.py --no-bump  # repackage current version

Updates manifest.json (version + hosts rebuilt from main.js constants),
index.json (version), dist/囧次元-<version>.zip and dist/SHA256SUMS.
The zip is reproducible: fixed timestamp and 0644 permissions.
"""
import argparse
import hashlib
import json
import re
import sys
import zipfile
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent


def bump(version: str) -> str:
    m = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)", version)
    if not m:
        raise ValueError(f"bad version: {version}")
    major, minor, patch = (int(x) for x in m.groups())
    return f"{major}.{minor}.{patch + 1}"


def hosts_from_main_js() -> list:
    text = (ROOT / "main.js").read_text(encoding="utf-8")
    hosts = []
    for key in ("ADDR_NODES", "DEFAULT_HOSTS"):
        m = re.search(key + r":\s*\[(.*?)\]", text, re.S)
        if not m:
            raise ValueError(f"{key} not found in main.js")
        for url in re.findall(r'"([^"]+)"', m.group(1)):
            host = urlparse(url).hostname
            if host and host not in hosts:
                hosts.append(host)
    return hosts


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--version", help="explicit version to release")
    ap.add_argument("--no-bump", action="store_true",
                    help="repackage the current manifest version")
    args = ap.parse_args()

    manifest_path = ROOT / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if args.version:
        if not re.fullmatch(r"\d+\.\d+\.\d+", args.version):
            print(f"bad version: {args.version}", file=sys.stderr)
            return 1
        version = args.version
    elif args.no_bump:
        version = manifest["version"]
    else:
        version = bump(manifest["version"])

    manifest["version"] = version
    manifest["hosts"] = hosts_from_main_js()
    manifest_text = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    manifest_path.write_text(manifest_text, encoding="utf-8")

    index_path = ROOT / "index.json"
    index = json.loads(index_path.read_text(encoding="utf-8"))
    for entry in index:
        if entry.get("id") == manifest.get("id"):
            entry["version"] = version
            entry["description"] = manifest.get("description", entry.get("description"))
    index_path.write_text(
        json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    dist = ROOT / "dist"
    dist.mkdir(exist_ok=True)
    for pattern in ("jcy-*.zip", "囧次元-*.zip"):
        for old in dist.glob(pattern):
            old.unlink()
    zip_path = dist / f"囧次元-{version}.zip"
    info = zipfile.ZipInfo("manifest.json", date_time=(1980, 1, 1, 0, 0, 0))
    info.external_attr = 0o644 << 16
    info.compress_type = zipfile.ZIP_DEFLATED
    main_info = zipfile.ZipInfo("main.js", date_time=(1980, 1, 1, 0, 0, 0))
    main_info.external_attr = 0o644 << 16
    main_info.compress_type = zipfile.ZIP_DEFLATED
    with zipfile.ZipFile(zip_path, "w") as z:
        z.writestr(info, manifest_text)
        z.writestr(main_info, (ROOT / "main.js").read_bytes())

    sha = hashlib.sha256(zip_path.read_bytes()).hexdigest()
    (dist / "SHA256SUMS").write_text(
        f"{sha}  {zip_path.name}\n", encoding="utf-8")
    print(json.dumps({"version": version, "zip": zip_path.name, "sha256": sha,
                      "hosts": manifest["hosts"]}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
