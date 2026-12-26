#!/usr/bin/env python3
"""Sync jcy guoapp module constants from upstream muedsa/plugscape-plugin-jcy.

Only stdlib. Run from anywhere: python3 scripts/sync_upstream.py
"""
import base64
import datetime
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.request
import zipfile

REPO = "muedsa/plugscape-plugin-jcy"
REF = "main"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAIN_JS = os.path.join(ROOT, "main.js")
MANIFEST = os.path.join(ROOT, "manifest.json")
LOCK = os.path.join(ROOT, "upstream-lock.json")
REPORT = os.path.join(ROOT, "sync-report.md")
DIST = os.path.join(ROOT, "dist")
INDEX = os.path.join(ROOT, "index.json")

PROTOCOL_FILES = [
    "src/consts.ts",
    "src/magic.ts",
    "src/bootstrap.ts",
    "src/api.ts",
    "src/bytes.ts",
    "src/device.ts",
    "src/config.ts",
    "src/play.ts",
    "src/media.ts",
    "src/detail.ts",
    "src/home.ts",
    "src/categories.ts",
    "src/search.ts",
    "src/models.ts",
]
PORTED_FILES = [f for f in PROTOCOL_FILES if f != "src/consts.ts"]

TOKEN = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")


def gh_get(url):
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": "guoapp-module-jcy-sync",
            "Accept": "application/vnd.github+json",
        },
    )
    if TOKEN:
        request.add_header("Authorization", "Bearer " + TOKEN)
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def fetch_file(path):
    payload = gh_get(
        "https://api.github.com/repos/%s/contents/%s?ref=%s" % (REPO, path, REF)
    )
    return base64.b64decode(payload["content"]).decode("utf-8")


def fetch_commit():
    payload = gh_get("https://api.github.com/repos/%s/commits/%s" % (REPO, REF))
    return payload["sha"]


def grab_string(src, name):
    match = re.search(
        r'export const ' + name + r'\s*=\s*["\']([^"\']*)["\']', src
    )
    if not match:
        raise RuntimeError("missing string constant " + name)
    return match.group(1)


def grab_number(src, name, default=None):
    match = re.search(r"export const " + name + r"\s*=\s*([0-9_ *+]+);", src)
    if not match:
        if default is not None:
            return default
        raise RuntimeError("missing number constant " + name)
    expr = match.group(1).replace("_", "")
    if not re.fullmatch(r"[0-9\s*+]+", expr):
        raise RuntimeError("unsupported number expression for " + name)
    return int(eval(expr, {"__builtins__": {}}, {}))


def grab_array(src, name):
    match = re.search(
        r"export const " + name + r"\s*=\s*\[(.*?)\]\s*as const;", src, re.S
    )
    if not match:
        raise RuntimeError("missing array constant " + name)
    return re.findall(r'"([^"]+)"', match.group(1))


def grab_regex(src, name):
    match = re.search(
        r"export const " + name + r"\s*=\s*(/[^\n;]+/[a-z]*);", src
    )
    if not match:
        raise RuntimeError("missing regex constant " + name)
    return match.group(1)


def grab_map(src, name):
    match = re.search(
        r"export const " + name + r"[^=]*=\s*\{(.*?)\};", src, re.S
    )
    if not match:
        raise RuntimeError("missing map constant " + name)
    pairs = re.findall(
        r'([A-Za-z0-9_\u4e00-\u9fff]+)\s*:\s*"([^"]+)"', match.group(1)
    )
    return pairs


def js(value):
    return json.dumps(value, ensure_ascii=False)


def build_block(consts):
    lines = ["// >>> SYNC CONSTANTS START", "var CFG = {"]
    lines.append("  APP_ID: %s," % js(consts["APP_ID"]))
    lines.append("  ADDR_APP_ID: %s," % js(consts["ADDR_APP_ID"]))
    nodes = ",\n".join("    " + js(v) for v in consts["ADDR_NODES"])
    lines.append("  ADDR_NODES: [\n%s\n  ]," % nodes)
    hosts = ",\n".join("    " + js(v) for v in consts["DEFAULT_HOSTS"])
    lines.append("  DEFAULT_HOSTS: [\n%s\n  ]," % hosts)
    lines.append('  BOOT_ROOT_KEY_HEX: %s,' % js(consts["BOOT_ROOT_KEY_HEX"]))
    lines.append("  BOOT_SV: %d," % consts["BOOT_SV"])
    lines.append("  BOOTSTRAP_SLOT_SECONDS: %d," % consts["BOOTSTRAP_SLOT_SECONDS"])
    lines.append("  WIRE_MASK_SLOT_SECONDS: %d," % consts["WIRE_MASK_SLOT_SECONDS"])
    lines.append(
        "  DEFAULT_MASTER_SECRET: %s," % js(consts["DEFAULT_MASTER_SECRET"])
    )
    lines.append("  DEFAULT_SIGN_SECRET: %s," % js(consts["DEFAULT_SIGN_SECRET"]))
    lines.append("  UA_API: %s," % js(consts["UA_API"]))
    lines.append("  API_TIMEOUT_MS: %d," % consts["API_TIMEOUT_MS"])
    lines.append("  RESOLVE_TIMEOUT_MS: %d," % consts["RESOLVE_TIMEOUT_MS"])
    lines.append("  BOOTSTRAP_TIMEOUT_MS: %d," % consts["BOOTSTRAP_TIMEOUT_MS"])
    lines.append(
        "  HOSTS_CACHE_TTL_MS: %d," % (consts["HOSTS_CACHE_TTL_SECONDS"] * 1000)
    )
    lines.append(
        "  BOOTSTRAP_CACHE_TTL_MS: %d,"
        % (consts["BOOTSTRAP_CACHE_TTL_SECONDS"] * 1000)
    )
    lines.append(
        "  CATEGORIES_CACHE_TTL_MS: %d,"
        % (consts["CATEGORIES_CACHE_TTL_SECONDS"] * 1000)
    )
    lines.append("  PAGE_SIZE: %d," % consts["PAGE_SIZE"])
    lines.append("  DEFAULT_CATEGORY_ID: %s," % js(consts["DEFAULT_CATEGORY_ID"]))
    lines.append("  DEFAULT_CAT_MAP: {")
    for key, value in consts["DEFAULT_CAT_MAP"]:
        lines.append("    %s: %s," % (js(key), js(value)))
    lines.append("  },")
    lines.append("  ADULT_RE: %s," % consts["ADULT_RE"])
    lines.append("  NON_ANIME_CAT_RE: %s" % consts["NON_ANIME_CAT_RE"])
    lines.append("};")
    lines.append("// <<< SYNC CONSTANTS END")
    return "\n".join(lines)


def parse_consts(src):
    return {
        "APP_ID": grab_string(src, "APP_ID"),
        "ADDR_APP_ID": grab_string(src, "ADDR_APP_ID"),
        "ADDR_NODES": grab_array(src, "ADDR_NODES"),
        "DEFAULT_HOSTS": grab_array(src, "DEFAULT_HOSTS"),
        "BOOT_ROOT_KEY_HEX": grab_string(src, "BOOT_ROOT_KEY_HEX"),
        "BOOT_SV": grab_number(src, "BOOT_SV"),
        "BOOTSTRAP_SLOT_SECONDS": grab_number(src, "BOOTSTRAP_SLOT_SECONDS"),
        "WIRE_MASK_SLOT_SECONDS": grab_number(src, "WIRE_MASK_SLOT_SECONDS"),
        "DEFAULT_MASTER_SECRET": grab_string(src, "DEFAULT_MASTER_SECRET"),
        "DEFAULT_SIGN_SECRET": grab_string(src, "DEFAULT_SIGN_SECRET"),
        "UA_API": grab_string(src, "UA_API"),
        "API_TIMEOUT_MS": grab_number(src, "API_TIMEOUT_MS"),
        "RESOLVE_TIMEOUT_MS": grab_number(src, "RESOLVE_TIMEOUT_MS"),
        "BOOTSTRAP_TIMEOUT_MS": grab_number(src, "BOOTSTRAP_TIMEOUT_MS"),
        "HOSTS_CACHE_TTL_SECONDS": grab_number(src, "HOSTS_CACHE_TTL_SECONDS"),
        "BOOTSTRAP_CACHE_TTL_SECONDS": grab_number(
            src, "BOOTSTRAP_CACHE_TTL_SECONDS"
        ),
        "CATEGORIES_CACHE_TTL_SECONDS": grab_number(
            src, "CATEGORIES_CACHE_TTL_SECONDS"
        ),
        "PAGE_SIZE": grab_number(src, "PAGE_SIZE"),
        "DEFAULT_CATEGORY_ID": grab_string(src, "DEFAULT_CATEGORY_ID"),
        "DEFAULT_CAT_MAP": grab_map(src, "DEFAULT_CAT_MAP"),
        "ADULT_RE": grab_regex(src, "ADULT_RE"),
        "NON_ANIME_CAT_RE": grab_regex(src, "NON_ANIME_CAT_RE"),
    }


def sha256_text(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def bump_patch(version):
    parts = version.split(".")
    if len(parts) != 3 or not all(p.isdigit() for p in parts):
        return version
    return "%s.%s.%d" % (parts[0], parts[1], int(parts[2]) + 1)


def host_from_url(url):
    match = re.match(r"^https?://([^/:]+)", url)
    return match.group(1) if match else ""


def set_output(key, value):
    path = os.environ.get("GITHUB_OUTPUT")
    if path:
        with open(path, "a", encoding="utf-8") as handle:
            handle.write("%s=%s\n" % (key, str(value).lower() if isinstance(value, bool) else value))


def main():
    consts_src = fetch_file("src/consts.ts")
    consts = parse_consts(consts_src)
    block = build_block(consts)

    main_src = open(MAIN_JS, encoding="utf-8").read()
    pattern = re.compile(
        r"// >>> SYNC CONSTANTS START.*?// <<< SYNC CONSTANTS END", re.S
    )
    updated_main, replaced = pattern.subn(block, main_src, count=1)
    if not replaced:
        raise RuntimeError("main.js missing SYNC CONSTANTS markers")
    constants_changed = updated_main != main_src

    manifest = json.load(open(MANIFEST, encoding="utf-8"))
    hosts = list(manifest.get("hosts", []))
    for url in consts["ADDR_NODES"] + consts["DEFAULT_HOSTS"]:
        host = host_from_url(url)
        if host and host not in hosts:
            hosts.append(host)
    hosts_changed = hosts != manifest.get("hosts", [])
    if hosts_changed:
        manifest["hosts"] = hosts

    version_bumped = False
    if constants_changed or hosts_changed:
        manifest["version"] = bump_patch(manifest.get("version", "1.0.0"))
        version_bumped = True
        open(MANIFEST, "w", encoding="utf-8").write(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
        )

    hashes = {}
    changed_ported = []
    old_lock = {}
    if os.path.exists(LOCK):
        try:
            old_lock = json.load(open(LOCK, encoding="utf-8"))
        except json.JSONDecodeError:
            old_lock = {}
    old_files = old_lock.get("files", {})
    for path in PROTOCOL_FILES:
        text_value = consts_src if path == "src/consts.ts" else fetch_file(path)
        digest = sha256_text(text_value)
        hashes[path] = digest
        if path in PORTED_FILES and old_files.get(path) not in (None, digest):
            changed_ported.append(path)

    commit = fetch_commit()
    lock = {
        "repo": REPO,
        "ref": REF,
        "commit": commit,
        "checked_at": datetime.datetime.now(datetime.timezone.utc).strftime(
            "%Y-%m-%dT%H:%M:%SZ"
        ),
        "files": hashes,
    }
    open(LOCK, "w", encoding="utf-8").write(
        json.dumps(lock, ensure_ascii=False, indent=2) + "\n"
    )

    if version_bumped:
        open(MAIN_JS, "w", encoding="utf-8").write(updated_main)

    if changed_ported:
        lines = [
            "# 上游协议文件变更",
            "",
            "上游 `%s` 的移植参考文件发生变化，需要人工复核 `main.js` 对应实现：" % REPO,
            "",
        ]
        for path in changed_ported:
            lines.append("- `%s`" % path)
        lines += [
            "",
            "常量与清单已自动同步；协议代码变更不会自动合并。",
            "复核通过后请更新 `upstream-lock.json` 对应哈希。",
            "",
        ]
        open(REPORT, "w", encoding="utf-8").write("\n".join(lines))
    elif os.path.exists(REPORT):
        os.remove(REPORT)

    os.makedirs(DIST, exist_ok=True)
    version = manifest.get("version", "1.0.0")
    zip_name = "jcy-%s.zip" % version
    zip_path = os.path.join(DIST, zip_name)
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.write(MANIFEST, "manifest.json")
        archive.write(MAIN_JS, "main.js")
    digest = hashlib.sha256(open(zip_path, "rb").read()).hexdigest()
    open(os.path.join(DIST, "SHA256SUMS"), "w", encoding="utf-8").write(
        "%s  %s\n" % (digest, zip_name)
    )

    repo_field = os.environ.get("GITHUB_REPOSITORY", "")
    if not repo_field and os.path.exists(INDEX):
        try:
            existing_index = json.load(open(INDEX, encoding="utf-8"))
            if existing_index and isinstance(existing_index[0], dict):
                repo_field = existing_index[0].get("repo", "")
        except (json.JSONDecodeError, IndexError, KeyError, TypeError):
            repo_field = ""
    index = [
        {
            "id": manifest["id"],
            "name": manifest["name"],
            "version": version,
            "description": manifest.get("description", ""),
            "repo": repo_field,
            "adult": bool(manifest.get("adult", False)),
        }
    ]
    open(INDEX, "w", encoding="utf-8").write(
        json.dumps(index, ensure_ascii=False, indent=2) + "\n"
    )

    set_output("changed", constants_changed or hosts_changed or bool(changed_ported))
    set_output("constants_changed", constants_changed)
    set_output("hosts_changed", hosts_changed)
    set_output("version_bumped", version_bumped)
    set_output("version", version)
    set_output("tag", "v" + version)
    set_output("protocol_changed", bool(changed_ported))
    set_output("zip", os.path.join("dist", zip_name))
    set_output("sha256", digest)
    print("synced %s@%s" % (REPO, commit[:12]))
    print("constants_changed=%s hosts_changed=%s version=%s" % (constants_changed, hosts_changed, version))
    if changed_ported:
        print("protocol_changed=" + ",".join(changed_ported))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:  # noqa: BLE001
        print("sync failed: %s" % error, file=sys.stderr)
        sys.exit(1)
