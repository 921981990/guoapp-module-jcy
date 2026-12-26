#!/usr/bin/env python3
"""Sync jcy guoapp module constants from upstream muedsa/plugscape-plugin-jcy.

Only stdlib. Run from anywhere: python3 scripts/sync_upstream.py
"""
import base64
import datetime
import hashlib
import io
import json
import os
import re
import sys
import urllib.error
import urllib.parse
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


def fetch_file(path, ref=REF):
    payload = gh_get(
        "https://api.github.com/repos/%s/contents/%s?ref=%s"
        % (REPO, urllib.parse.quote(path), urllib.parse.quote(ref, safe=""))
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
    return [a or b for a, b in re.findall(r'"([^"]+)"|\'([^\']+)\'', match.group(1))]


def grab_regex(src, name):
    match = re.search(
        r"export const " + name + r"\s*=\s*(/[^\n;]+/[a-z]*);", src
    )
    if not match:
        raise RuntimeError("missing regex constant " + name)
    # Strip stateful flags: main.js reuses these regexes with .test(),
    # where /g or /y would make results alternate between calls.
    return re.sub(r"/[a-z]*$", lambda m: "/" + m.group(0)[1:].replace("g", "").replace("y", ""), match.group(1))


def grab_map(src, name):
    match = re.search(
        r"export const " + name + r"[^=]*=\s*\{(.*?)\};", src, re.S
    )
    if not match:
        raise RuntimeError("missing map constant " + name)
    pairs = re.findall(
        r'"?([A-Za-z0-9_\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+)"?\s*:\s*"([^"]+)"',
        match.group(1),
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
    parts = str(version).split(".")
    if len(parts) != 3 or not all(p.isdigit() for p in parts):
        raise RuntimeError("cannot bump non-semver version %r" % (version,))
    return "%s.%s.%d" % (parts[0], parts[1], int(parts[2]) + 1)


def validate_consts(consts):
    for name in ("APP_ID", "ADDR_APP_ID", "DEFAULT_MASTER_SECRET",
                 "DEFAULT_SIGN_SECRET", "UA_API", "DEFAULT_CATEGORY_ID"):
        if not consts[name]:
            raise RuntimeError("empty string constant " + name)
    for name in ("ADDR_NODES", "DEFAULT_HOSTS"):
        if not consts[name] or not all(
            re.match(r"^https?://[^/\s]+", url) for url in consts[name]
        ):
            raise RuntimeError("invalid URL list constant " + name)
    if not re.fullmatch(r"[0-9a-fA-F]{64}", consts["BOOT_ROOT_KEY_HEX"]):
        raise RuntimeError("BOOT_ROOT_KEY_HEX is not 32 bytes of hex")
    for name, value in consts.items():
        if isinstance(value, int) and value <= 0:
            raise RuntimeError("non-positive number constant " + name)
    if not consts["DEFAULT_CAT_MAP"]:
        raise RuntimeError("DEFAULT_CAT_MAP parsed as empty")


def read_text_if_exists(path):
    if not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as handle:
        return handle.read()


def write_atomic(path, data):
    tmp = path + ".tmp"
    mode = "wb" if isinstance(data, bytes) else "w"
    with open(tmp, mode) as handle:
        handle.write(data)
    os.replace(tmp, path)


def build_zip_bytes(manifest_text, main_text):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, text_value in (("manifest.json", manifest_text),
                                 ("main.js", main_text)):
            info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            archive.writestr(info, text_value.encode("utf-8"))
    return buffer.getvalue()


def host_from_url(url):
    match = re.match(r"^https?://([^/:]+)", url)
    return match.group(1) if match else ""


def set_output(key, value):
    path = os.environ.get("GITHUB_OUTPUT")
    if path:
        with open(path, "a", encoding="utf-8") as handle:
            handle.write("%s=%s\n" % (key, str(value).lower() if isinstance(value, bool) else value))


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    force_bump = "--bump-version" in argv
    ack_protocol = "--ack-protocol" in argv
    unknown = [a for a in argv if a not in ("--bump-version", "--ack-protocol")]
    if unknown:
        raise RuntimeError("unknown arguments: %s" % ", ".join(unknown))

    # Fetch everything first, pinned to one upstream commit, so a failure
    # or a mid-run upstream push cannot leave half-written local files.
    commit = fetch_commit()
    consts_src = fetch_file("src/consts.ts", commit)
    consts = parse_consts(consts_src)
    validate_consts(consts)
    upstream_texts = {"src/consts.ts": consts_src}
    for path in PROTOCOL_FILES:
        if path not in upstream_texts:
            upstream_texts[path] = fetch_file(path, commit)
    block = build_block(consts)

    main_src = read_text_if_exists(MAIN_JS)
    if main_src is None:
        raise RuntimeError("main.js missing")
    pattern = re.compile(
        r"// >>> SYNC CONSTANTS START.*?// <<< SYNC CONSTANTS END", re.S
    )
    updated_main, replaced = pattern.subn(block, main_src, count=1)
    if not replaced:
        raise RuntimeError("main.js missing SYNC CONSTANTS markers")
    constants_changed = updated_main != main_src

    manifest_text = read_text_if_exists(MANIFEST)
    manifest = json.loads(manifest_text) if manifest_text else {}
    # Rebuild from current constants so stale hosts are pruned instead of
    # accumulating forever. Manual hosts in manifest.json are not kept.
    hosts = []
    for url in consts["ADDR_NODES"] + consts["DEFAULT_HOSTS"]:
        host = host_from_url(url)
        if host and host not in hosts:
            hosts.append(host)
    hosts_changed = hosts != manifest.get("hosts", [])
    if hosts_changed:
        manifest["hosts"] = hosts

    old_index_version = None
    repo_field = os.environ.get("GITHUB_REPOSITORY", "")
    index_text = read_text_if_exists(INDEX)
    if index_text:
        try:
            existing_index = json.loads(index_text)
            if existing_index and isinstance(existing_index[0], dict):
                old_index_version = existing_index[0].get("version")
                if not repo_field:
                    repo_field = existing_index[0].get("repo", "")
        except (json.JSONDecodeError, IndexError, KeyError, TypeError):
            pass

    version_bumped = False
    bumped_in_script = False
    if constants_changed or hosts_changed or force_bump:
        manifest["version"] = bump_patch(manifest.get("version", "1.0.0"))
        version_bumped = True
        bumped_in_script = True
    elif old_index_version and old_index_version != manifest.get("version"):
        # Version was bumped by hand; treat this run as its release.
        version_bumped = True
    version = manifest.get("version", "1.0.0")
    new_manifest_text = (
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
        if (hosts_changed or bumped_in_script)
        else manifest_text
    )

    old_lock = {}
    lock_text = read_text_if_exists(LOCK)
    if lock_text is not None:
        try:
            old_lock = json.loads(lock_text)
        except json.JSONDecodeError as error:
            raise RuntimeError("upstream-lock.json is not valid JSON: %s" % error)
    old_files = old_lock.get("files", {})
    old_pending = old_lock.get("pending_protocol_files", {}) or {}
    hashes = {}
    pending = {}
    for path in PROTOCOL_FILES:
        digest = sha256_text(upstream_texts[path])
        baseline = old_files.get(path)
        if path in PORTED_FILES and baseline is not None and not ack_protocol:
            if digest != baseline:
                # Keep the old baseline until a human acknowledges the
                # drift with --ack-protocol, so the reminder cannot be
                # lost by a failed issue step or a premature close.
                hashes[path] = baseline
                pending[path] = digest
                continue
        hashes[path] = digest
    changed_ported = sorted(pending)

    lock = {
        "repo": REPO,
        "ref": REF,
        "commit": commit,
        "checked_at": old_lock.get("checked_at")
        if (
            old_lock.get("commit") == commit
            and old_files == hashes
            and old_pending == pending
            and old_lock.get("checked_at")
        )
        else datetime.datetime.now(datetime.timezone.utc).strftime(
            "%Y-%m-%dT%H:%M:%SZ"
        ),
        "files": hashes,
    }
    if pending:
        lock["pending_protocol_files"] = pending
    new_lock_text = json.dumps(lock, ensure_ascii=False, indent=2) + "\n"

    report_text = None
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
            "复核并完成移植后，运行 `python3 scripts/sync_upstream.py --ack-protocol`",
            "确认接受新哈希，否则后续同步会继续提醒。",
            "",
        ]
        report_text = "\n".join(lines)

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
    new_index_text = json.dumps(index, ensure_ascii=False, indent=2) + "\n"

    zip_name = "jcy-%s.zip" % version
    zip_path = os.path.join(DIST, zip_name)
    zip_bytes = build_zip_bytes(new_manifest_text, updated_main)
    digest = hashlib.sha256(zip_bytes).hexdigest()
    sha_text = "%s  %s\n" % (digest, zip_name)
    old_zip_bytes = None
    if os.path.exists(zip_path):
        with open(zip_path, "rb") as handle:
            old_zip_bytes = handle.read()
    stale_zips = []
    if os.path.isdir(DIST):
        for name in os.listdir(DIST):
            if name.startswith("jcy-") and name.endswith(".zip") and name != zip_name:
                stale_zips.append(os.path.join(DIST, name))

    outputs = [
        (MAIN_JS, updated_main, main_src),
        (MANIFEST, new_manifest_text, manifest_text),
        (LOCK, new_lock_text, lock_text),
        (INDEX, new_index_text, index_text),
        (REPORT, report_text, read_text_if_exists(REPORT)),
        (os.path.join(DIST, "SHA256SUMS"), sha_text,
         read_text_if_exists(os.path.join(DIST, "SHA256SUMS"))),
    ]
    changed = (
        any(new != old for _, new, old in outputs)
        or old_zip_bytes != zip_bytes
        or bool(stale_zips)
        or bool(changed_ported)
    )

    # Write phase: everything above is computed, so failures here are
    # limited to local I/O. Each file is replaced atomically.
    os.makedirs(DIST, exist_ok=True)
    for path, new, old in outputs:
        if new is None:
            if old is not None and os.path.exists(path):
                os.remove(path)
        elif new != old:
            write_atomic(path, new)
    if old_zip_bytes != zip_bytes:
        write_atomic(zip_path, zip_bytes)
    for stale in stale_zips:
        os.remove(stale)

    set_output("changed", changed)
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
