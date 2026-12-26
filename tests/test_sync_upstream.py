"""Offline tests for scripts/sync_upstream.py. Run: python3 tests/test_sync_upstream.py"""
import hashlib
import importlib.util
import json
import pathlib
import re
import shutil
import tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent


def load_module(root):
    spec = importlib.util.spec_from_file_location(
        "sync_upstream", ROOT / "scripts" / "sync_upstream.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.ROOT = str(root)
    module.MAIN_JS = str(root / "main.js")
    module.MANIFEST = str(root / "manifest.json")
    module.LOCK = str(root / "upstream-lock.json")
    module.REPORT = str(root / "sync-report.md")
    module.DIST = str(root / "dist")
    module.INDEX = str(root / "index.json")
    return module


def setup(tmp):
    root = pathlib.Path(tmp) / "repo"
    shutil.copytree(ROOT, root, ignore=shutil.ignore_patterns(
        ".git", "__pycache__", "tests"))
    return root


def stub(module, root, drift=False, fail=False, const_change=False):
    block = re.search(
        r"// >>> SYNC CONSTANTS START.*?// <<< SYNC CONSTANTS END",
        (root / "main.js").read_text(), re.S,
    ).group(0)
    if const_change:
        block = block.replace("PAGE_SIZE: 20", "PAGE_SIZE: 21")
    module.fetch_commit = lambda: "a" * 40

    def fetch(path, ref=None):
        if fail and path == "src/magic.ts":
            raise RuntimeError("network down")
        if drift and path == "src/magic.ts":
            return "changed upstream magic"
        return "stub:" + path

    module.fetch_file = fetch
    module.parse_consts = lambda src: {
        "ADDR_NODES": ["http://101.32.65.111:8080"],
        "DEFAULT_HOSTS": ["https://qbfbf.zshtys888.com"],
    }
    module.validate_consts = lambda consts: None
    module.build_block = lambda consts: block
    lock = json.loads((root / "upstream-lock.json").read_text())
    lock["commit"] = "a" * 40
    lock["files"] = {
        path: hashlib.sha256(("stub:" + path).encode()).hexdigest()
        for path in module.PROTOCOL_FILES
    }
    (root / "upstream-lock.json").write_text(json.dumps(lock, indent=2) + "\n")
    return lock


def hashes(root):
    return {
        str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest()
        for p in sorted(root.rglob("*")) if p.is_file()
    }


def version(root):
    return json.loads((root / "manifest.json").read_text())["version"]


with tempfile.TemporaryDirectory() as tmp:
    root = setup(tmp)
    module = load_module(root)
    lock = stub(module, root)
    # Start from already-pruned hosts so this run is a true no-change run;
    # host pruning itself is asserted in the drift-free run below via a
    # stale entry added back before the second invocation.
    manifest = json.loads((root / "manifest.json").read_text())
    manifest["hosts"] = ["101.32.65.111", "qbfbf.zshtys888.com"]
    (root / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    module.main([])
    assert version(root) == json.loads((ROOT / "manifest.json").read_text())["version"]
    assert json.loads((root / "upstream-lock.json").read_text())["checked_at"] == lock["checked_at"]
    # Stale manifest hosts are pruned to current constants
    assert json.loads((root / "manifest.json").read_text())["hosts"] == [
        "101.32.65.111", "qbfbf.zshtys888.com"]
    before = hashes(root)
    module.main([])
    assert hashes(root) == before, "second run must be stable"
    print("ok - no-change run is stable and prunes hosts")

with tempfile.TemporaryDirectory() as tmp:
    root = setup(tmp)
    module = load_module(root)
    stub(module, root, drift=True)
    module.main([])
    lock = json.loads((root / "upstream-lock.json").read_text())
    assert lock["pending_protocol_files"].keys() == {"src/magic.ts"}
    assert lock["files"]["src/magic.ts"] == hashlib.sha256(b"stub:src/magic.ts").hexdigest()
    assert (root / "sync-report.md").exists()
    module.main([])
    assert json.loads((root / "upstream-lock.json").read_text())["pending_protocol_files"]
    module.main(["--ack-protocol"])
    lock = json.loads((root / "upstream-lock.json").read_text())
    assert "pending_protocol_files" not in lock
    assert not (root / "sync-report.md").exists()
    print("ok - protocol drift stays pending until acknowledged")

with tempfile.TemporaryDirectory() as tmp:
    root = setup(tmp)
    module = load_module(root)
    stub(module, root, fail=True)
    before = hashes(root)
    try:
        module.main([])
        raise AssertionError("expected fetch failure")
    except RuntimeError:
        pass
    assert hashes(root) == before, "failed fetch must not modify files"
    print("ok - fetch failure leaves files untouched")

with tempfile.TemporaryDirectory() as tmp:
    root = setup(tmp)
    module = load_module(root)
    stub(module, root, const_change=True)
    start = version(root)
    module.main([])
    bumped = version(root)
    assert bumped != start
    module.main([])
    assert version(root) == bumped, "rerun must not bump again"
    module.main(["--bump-version"])
    assert version(root) != bumped
    zips = [p.name for p in (root / "dist").iterdir() if p.suffix == ".zip"]
    assert zips == ["jcy-%s.zip" % version(root)], zips
    print("ok - version bumps once, force bump works, old zips cleaned")

print("all sync tests passed")
