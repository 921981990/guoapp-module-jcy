// Live health check: run main.js against the real jcy API with a mock host.
// Exits 0 when categories/catalog/search/detail/resolve all work, 1 otherwise.
// Prints one JSON summary line on stdout; details go to stderr.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { execFileSync } = require("child_process");

const cache = {};
const logs = [];

function syncFetch(req) {
  const timeoutSec = Math.max(1, Math.ceil((req.timeoutMs || 15000) / 1000));
  const args = ["-sS", "--max-time", String(timeoutSec), "-X", req.method || "GET",
    "-w", "\n__STATUS__:%{http_code}"];
  for (const [k, v] of Object.entries(req.headers || {})) args.push("-H", k + ": " + v);
  let input = null;
  if (req.body) { input = Buffer.from(req.body); args.push("--data-binary", "@-"); }
  args.push(req.url);
  const out = execFileSync("curl", args, { input, maxBuffer: 64 * 1024 * 1024 });
  const marker = Buffer.from("\n__STATUS__:");
  const idx = out.lastIndexOf(marker);
  return {
    status: Number(out.subarray(idx + marker.length).toString()),
    headers: {},
    body: new Uint8Array(out.subarray(0, idx)),
  };
}

const host = {
  source: "jcy",
  log: (m) => logs.push(String(m)),
  utf8Encode: (s) => new TextEncoder().encode(s),
  utf8Decode: (b) => new TextDecoder().decode(b),
  hexEncode: (b) => Buffer.from(b).toString("hex"),
  hexDecode: (h) => new Uint8Array(Buffer.from(h, "hex")),
  preserveIntegers: (s) => s,
  sha256: (b) => new Uint8Array(crypto.createHash("sha256").update(b).digest()),
  sha512: (b) => new Uint8Array(crypto.createHash("sha512").update(b).digest()),
  md5: (b) => new Uint8Array(crypto.createHash("md5").update(b).digest()),
  randomBytes: (n) => new Uint8Array(crypto.randomBytes(n)),
  cacheGet: (k) => (k in cache ? cache[k] : null),
  cacheSet: (k, v) => { cache[k] = v; },
  loadState: () => "android-" + crypto.randomBytes(8).toString("hex"),
  saveState: () => {},
  aesCbcDecrypt: (key, iv, data) => {
    const d = crypto.createDecipheriv("aes-256-cbc", key, iv);
    d.setAutoPadding(false);
    return new Uint8Array(Buffer.concat([d.update(data), d.final()]));
  },
  base64Decode: (s) => new Uint8Array(Buffer.from(s, "base64")),
  dramaId: (id) => "jcy:" + id,
  chapterId: (v, c) => "jcy:" + v + ":" + c,
  setDynamicHosts: () => {},
  fetch: syncFetch,
};

const sandbox = { host, module: { exports: {} }, console, Date, Math, JSON };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8"), sandbox);
const api = sandbox.module.exports;

const steps = [];
function step(name, fn, check) {
  const t0 = Date.now();
  try {
    const r = fn();
    const ok = check(r);
    steps.push({ name, ok, ms: Date.now() - t0, error: ok ? null : "unexpected result" });
    return ok ? r : null;
  } catch (e) {
    steps.push({ name, ok: false, ms: Date.now() - t0, error: String(e && e.message || e).slice(0, 200) });
    return null;
  }
}

// Randomize category, page, keyword, title and episode every run so the
// daily check does not leave a fixed request pattern.
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const pause = () => {
  const ms = 500 + Math.floor(Math.random() * 2000);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};
const KEYWORDS = ["鬼灭", "进击", "咒术", "海贼", "火影", "间谍", "葬送", "药屋",
  "排球", "网球", "柯南", "哆啦", "樱桃", "蜡笔", "奥特", "假面", "斗罗", "吞噬",
  "完美", "遮天", "凡人", "仙逆", "牧神", "剑来", "雪鹰", "武动", "元尊", "大主宰"];

const cats = step("categories", () => api.categories(true),
  (r) => Array.isArray(r) && r.length > 0);
pause();
// Some categories hold only a handful of items （电视剧/更多精彩/韩国动漫）,
// so a random page 2-3 legitimately comes back empty and must not fail the
// check. Shuffle the categories and try page 1 of up to four of them; the
// step only fails when every tried category returns nothing.
step("catalog", () => {
  const shuffled = (cats || []).slice().sort(() => Math.random() - 0.5);
  let last = null;
  for (const cat of shuffled.slice(0, 4)) {
    last = api.catalogPage(1, cat.id);
    const count = last && Array.isArray(last.items) ? last.items.length : 0;
    console.error("catalog try category=" + (cat.name || cat.id) + " items=" + count);
    if (count > 0) return last;
    pause();
  }
  return last;
}, (r) => r && Array.isArray(r.items) && r.items.length > 0);
pause();
const keyword = pick(KEYWORDS);
const search = step("search", () => api.search(1, keyword),
  (r) => r && Array.isArray(r.items) && r.items.length > 0);
let detail = null;
if (search) {
  pause();
  const item = pick(search.items.slice(0, 10));
  console.error("picked keyword=" + keyword + " title=" + (item.title || item.sourceId));
  detail = step("detail", () => api.detail(item.sourceId),
    (r) => r && r.drama && Array.isArray(r.chapters) && r.chapters.length > 0);
}
if (detail) {
  pause();
  step("resolveMedia",
    () => api.resolveMedia({ chapter: pick(detail.chapters), dramaTitle: detail.drama.title }),
    (r) => r && typeof r.url === "string" && /^https?:\/\//.test(r.url));
}

const ok = steps.length === 5 && steps.every((s) => s.ok);
for (const s of steps) {
  console.error(`${s.ok ? "OK  " : "FAIL"} ${s.name} ${s.ms}ms${s.error ? " " + s.error : ""}`);
}
console.log(JSON.stringify({ ok, steps }));
process.exit(ok ? 0 : 1);
