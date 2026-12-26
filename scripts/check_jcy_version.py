#!/usr/bin/env python3
"""Check jcy555.com for a newer 囧次元 Android release than the baseline.

Baseline lives in jcy-version.json at the repo root. Prints one JSON line:
{"ok": bool, "changed": bool, "baseline": {...}, "current": {...}|null, "error": str|null}
Exit code is always 0; the workflow decides what to do with the result.
"""
import json
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASELINE_FILE = ROOT / "jcy-version.json"
SITE = "https://jcy555.com/"
APK_RE = re.compile(r"jcy-(\d+\.\d+\.\d+)-vc(\d+)-\.apk")
HREF_RE = re.compile(r'href="(https?://[^"]*jcy-\d+\.\d+\.\d+-vc\d+-\.apk)"')


def main() -> int:
    baseline = json.loads(BASELINE_FILE.read_text(encoding="utf-8"))
    result = {"ok": False, "changed": False, "baseline": baseline,
              "current": None, "error": None}
    try:
        req = urllib.request.Request(
            SITE, headers={"User-Agent": "Mozilla/5.0 (Linux; Android 14)"})
        html = urllib.request.urlopen(req, timeout=30).read().decode(
            "utf-8", "replace")
        m = APK_RE.search(html)
        if not m:
            result["error"] = "no APK version found on homepage"
            print(json.dumps(result, ensure_ascii=False))
            return 0
        href = HREF_RE.search(html)
        current = {
            "android_version": m.group(1),
            "version_code": int(m.group(2)),
            "apk_url": href.group(1) if href else None,
        }
        result["ok"] = True
        result["current"] = current
        result["changed"] = (
            current["version_code"] != baseline.get("version_code")
            or current["android_version"] != baseline.get("android_version"))
    except Exception as e:  # network/site errors are reported, not raised
        result["error"] = f"{type(e).__name__}: {e}"[:200]
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
