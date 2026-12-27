// 囧次元 guoapp 站源模块
// 协议逆向自囧次元官方安卓版（jcy555.com）。
// 所有函数同步执行；MagicSDK V3 加解密在模块内实现，只调用宿主提供的同步原语。

// >>> CONSTANTS START
var CFG = {
  APP_ID: "316890437103771648",
  ADDR_APP_ID: "2090640174649008128",
  ADDR_NODES: [
    "http://101.32.65.111:8080",
    "http://43.162.221.241:8080",
    "http://43.162.187.126:8080"
  ],
  DEFAULT_HOSTS: [
    "https://qbfbf.zshtys888.com",
    "https://rgxbm.xiaoxiangkj.com",
    "http://1.14.219.185:7090"
  ],
  BOOT_ROOT_KEY_HEX: "1b42b73cb747d2d12edefd868a7b9347d48d96d875515bd2b56b3f040386bb14",
  BOOT_SV: 1,
  BOOTSTRAP_SLOT_SECONDS: 2592000,
  WIRE_MASK_SLOT_SECONDS: 3600,
  DEFAULT_MASTER_SECRET: "cfa4effb3e5f5a53def03756dd9fa063",
  DEFAULT_SIGN_SECRET: "4305bcdd0babff8ae919dccdf4a6ce8a",
  UA_API: "okhttp/4.12.0",
  API_TIMEOUT_MS: 15000,
  RESOLVE_TIMEOUT_MS: 6000,
  BOOTSTRAP_TIMEOUT_MS: 8000,
  HOSTS_CACHE_TTL_MS: 21600000,
  LEARNED_HOSTS_TTL_MS: 2592000000,
  HOST_COOLDOWN_MS: 900000,
  BOOTSTRAP_CACHE_TTL_MS: 43200000,
  CATEGORIES_CACHE_TTL_MS: 21600000,
  CATALOG_CACHE_TTL_MS: 720000,
  DETAIL_CACHE_TTL_MS: 900000,
  STALE_CACHE_TTL_MS: 86400000,
  PAGE_SIZE: 20,
  DEFAULT_CATEGORY_ID: "316918479042117632",
  DEFAULT_CAT_MAP: {
    "日漫": "316918479042117632",
    "日本动漫": "316918479042117632",
    "國漫": "316918479834841088",
    "国漫": "316918479834841088",
    "国产动漫": "316918479834841088",
    "韓國動漫": "316918481483202560",
    "韩国动漫": "316918481483202560",
    "韓漫": "316918481483202560",
    "動漫電影": "316918480950525952",
    "动漫电影": "316918480950525952",
    "劇场版": "316918480950525952",
    "剧场版": "316918480950525952",
    "歐美動漫": "316918481835524097",
    "欧美动漫": "316918481835524097",
    "動態漫": "375846160431325184",
    "动态漫": "375846160431325184",
    "其他動漫": "316918480480763904",
    "其他动漫": "316918480480763904",
  },
  // Non-anime sections are dynamic, never deleted: 电影/电视剧/更多精彩
  // exist today (verified 2026-12-27: 电影 returns zero videos, 更多精彩
  // only holds 电视剧 items); 综艺/纪录片/体育/直播/短剧/电影解说/午夜
  // do not exist yet and were a defensive hide-list until 2026-12-27,
  // when the user asked for the same dynamic treatment. Each category
  // refresh probes dynamic sections and they appear in the header only
  // once they actually hold watchable items; inside them (and on the
  // detail page) items are watchable, while search/home stay strict.
  // 电影/电视剧/更多精彩 are anchored so 动漫电影 is unaffected; the
  // rest match as substrings so 综艺节目/体育赛事 style names are
  // covered, except 午夜 which must start the name and not be followed by
  // 动漫/动画， so a normal anime section like 午夜动漫 is not caught.
  DYNAMIC_CAT_RE: /^电影$|^电视剧$|^更多精彩$|电影解说|真人短剧|短剧|综艺|纪录片|体育|直播|^午夜(?!动漫|动画)/,
  DYNAMIC_CAT_PROBE_TTL_MS: 21600000
};
// <<< CONSTANTS END

var KV = {
  DID: "jcy.v1.did",
  HOSTS: "jcy.v1.hosts",
  LEARNED_HOSTS: "jcy.v1.hostsLearned",
  HOST_HEALTH: "jcy.v1.hostHealth",
  BOOT: "jcy.v1.boot",
  CATS: "jcy.v1.cats",
  CAT_PROBE: "jcy.v1.catProbe"
};

var state = {
  hosts: null,
  hostHealth: null,
  masterSecret: "",
  signSecret: "",
  deviceSecret: "",
  secretsLoaded: false,
  deviceId: "",
  categories: null,
  bfScheduleCache: null,
  lastRefreshAt: 0
};

function text(v) {
  return v === null || v === undefined ? "" : String(v);
}

function trim(v) {
  return text(v).replace(/^\s+|\s+$/g, "");
}

function isRecord(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asArray(v) {
  return Array.isArray(v) ? v : [];
}

function asRecord(v) {
  return isRecord(v) ? v : {};
}

function positiveInt(v, fallback) {
  var n = Number(v);
  return Math.floor(n) === n && n > 0 ? n : fallback;
}

// Traditional->simplified for category/tag vocabulary. The live API
// returns one simplified category set (verified 2026-12-27), but the
// built-in fallback map lists traditional names first and item tags
// carry traditional category names (e.g. 韓國動漫 next to categoryName
// 韩国动漫), which showed up as duplicated simp/trad headers and tags.
var TRAD_TO_SIMP = {
  "國": "国", "韓": "韩", "動": "动", "歐": "欧", "態": "态", "電": "电",
  "視": "视", "劇": "剧", "場": "场", "綜": "综", "藝": "艺", "紀": "纪",
  "錄": "录", "體": "体", "倫": "伦", "裡": "里", "寫": "写", "熱": "热",
  "戰": "战", "鬥": "斗", "險": "险", "勵": "励", "歡": "欢", "愛": "爱",
  "學": "学", "園": "园", "偵": "侦", "懸": "悬", "驚": "惊", "嚇": "吓"
};

function normalizeCategoryName(name) {
  var value = trim(name);
  var out = "";
  for (var i = 0; i < value.length; i++) {
    var ch = value.charAt(i);
    out += TRAD_TO_SIMP[ch] || ch;
  }
  return out;
}

function uniqueStrings(list) {
  var seen = {};
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var value = list[i];
    if (!value || seen[value]) continue;
    seen[value] = true;
    out.push(value);
  }
  return out;
}

function splitCsv(value) {
  var parts = text(value).split(",");
  var out = [];
  for (var i = 0; i < parts.length; i++) {
    var item = trim(parts[i]);
    if (item) out.push(item);
  }
  return uniqueStrings(out);
}

function toBytes(s) {
  return host.utf8Encode(String(s));
}

function fromBytes(b) {
  return host.utf8Decode(b);
}

function hexOf(b) {
  return host.hexEncode(b);
}

function bytesOfHex(h) {
  return host.hexDecode(String(h));
}

function concatBytes(parts) {
  var total = 0;
  var i;
  for (i = 0; i < parts.length; i++) total += parts[i].length;
  var out = new Uint8Array(total);
  var offset = 0;
  for (i = 0; i < parts.length; i++) {
    out.set(parts[i], offset);
    offset += parts[i].length;
  }
  return out;
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function readU16BE(bytes, offset) {
  return ((bytes[offset] << 8) | bytes[offset + 1]) >>> 0;
}

function readU32BE(bytes, offset) {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readU32LE(bytes, offset) {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function writeU32BE(bytes, offset, value) {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}

function writeU64BE(value) {
  var out = new Uint8Array(8);
  var high = Math.floor(value / 4294967296) >>> 0;
  var low = value >>> 0;
  writeU32BE(out, 0, high);
  writeU32BE(out, 4, low);
  return out;
}

function parseJson(textValue) {
  try {
    return JSON.parse(host.preserveIntegers(String(textValue)));
  } catch (e) {
    return null;
  }
}

function hmac(hashName, key, data) {
  var hashFn = hashName === "SHA-512" ? host.sha512 : host.sha256;
  var blockSize = hashName === "SHA-512" ? 128 : 64;
  var k = key;
  if (k.length > blockSize) k = hashFn(k);
  var padded = new Uint8Array(blockSize);
  padded.set(k);
  var ipad = new Uint8Array(blockSize);
  var opad = new Uint8Array(blockSize);
  for (var i = 0; i < blockSize; i++) {
    ipad[i] = padded[i] ^ 0x36;
    opad[i] = padded[i] ^ 0x5c;
  }
  var inner = hashFn(concatBytes([ipad, data]));
  return hashFn(concatBytes([opad, inner]));
}

function hmacSha256(key, data) {
  return hmac("SHA-256", key, data);
}

function pkcs7Unpad(bytes) {
  if (!bytes || bytes.length === 0) return bytes;
  var pad = bytes[bytes.length - 1];
  if (pad < 1 || pad > 16 || pad > bytes.length) return bytes;
  for (var i = bytes.length - pad; i < bytes.length; i++) {
    if (bytes[i] !== pad) return bytes;
  }
  return bytes.subarray(0, bytes.length - pad);
}

/* ==================== 缓存 ==================== */

function cacheTextGet(key) {
  try {
    var value = host.cacheGet(key);
    return value === null || value === undefined ? null : String(value);
  } catch (e) {
    return null;
  }
}

function cacheTextSet(key, value, ttlMs) {
  try {
    host.cacheSet(key, value, ttlMs);
  } catch (e) {
    host.log("jcy 缓存写入失败: " + e.message);
  }
}

function readCacheJson(key) {
  var raw = cacheTextGet(key);
  if (!raw) return null;
  return parseJson(raw);
}

function writeCacheJson(key, value, ttlMs) {
  cacheTextSet(key, JSON.stringify(value), ttlMs);
}

// Timestamped cache entry: fresh for freshTtlMs, then kept as a stale
// fallback (host cache TTL) so an API outage shows old data, not a blank.
function readTimedCache(key) {
  var entry = readCacheJson(key);
  if (!isRecord(entry) || !isFinite(Number(entry.t)) || entry.d === undefined) return null;
  return entry;
}

function writeTimedCache(key, data) {
  writeCacheJson(key, { t: Date.now(), d: data }, CFG.STALE_CACHE_TTL_MS);
}

function timedCacheFresh(entry, freshTtlMs) {
  return !!entry && Date.now() - Number(entry.t) < freshTtlMs;
}

/* ==================== MagicSDK V3 算法 ==================== */

function magicXorEncrypt(plain, key) {
  var out = new Uint8Array(plain.length);
  var previous = 0x5a;
  for (var i = 0; i < plain.length; i++) {
    var x =
      (plain[i] ^ (key[i & 7] || 0) ^ ((previous + i) & 0xff)) & 0xff;
    var cipher = ((x << 3) | (x >>> 5)) & 0xff;
    out[i] = cipher;
    previous = cipher;
  }
  return out;
}

function magicXorDecrypt(cipher, key) {
  var out = new Uint8Array(cipher.length);
  var previous = 0x5a;
  for (var i = 0; i < cipher.length; i++) {
    var current = cipher[i];
    var rotated = ((current >>> 3) | (current << 5)) & 0xff;
    out[i] =
      (rotated ^ ((previous + i) & 0xff) ^ (key[i & 7] || 0)) & 0xff;
    previous = current;
  }
  return out;
}

function magicRc4(data, key) {
  var s = new Uint8Array(256);
  var i;
  for (i = 0; i < 256; i++) s[i] = (i + 13) & 0xff;
  var j = 0;
  for (i = 0; i < 256; i++) {
    j = (j + s[i] + (key[i & 15] || 0) + (i ^ 0xaa)) & 0xff;
    var temporary = s[i];
    s[i] = s[j];
    s[j] = temporary;
  }
  var out = new Uint8Array(data.length);
  var a = 0x11;
  j = 0x22;
  for (i = 0; i < data.length; i++) {
    a = (a + j + 1) & 0xff;
    j = (j + s[a]) & 0xff;
    var swap = s[a];
    s[a] = s[j];
    s[j] = swap;
    var position = ((s[a] + s[j]) ^ (key[i & 15] || 0)) & 0xff;
    out[i] = data[i] ^ s[position];
  }
  return out;
}

var MB64_ALPHA =
  "ghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/abcdef";
var MB64_REV = null;

function magicBase64Decode(data) {
  if (!MB64_REV) {
    MB64_REV = new Int16Array(128);
    for (var i = 0; i < 128; i++) MB64_REV[i] = -1;
    for (var j = 0; j < MB64_ALPHA.length; j++) {
      MB64_REV[MB64_ALPHA.charCodeAt(j)] = j;
    }
  }
  var out = [];
  var buffer = 0;
  var bits = 0;
  for (var index = 0; index < data.length; index++) {
    var code = data[index];
    var value = code < 128 ? MB64_REV[code] : -1;
    if (value < 0) continue;
    buffer = ((buffer << 6) | value) & 0x3fffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

function magicTeaDecrypt(data, key) {
  var k0 = readU32BE(key, 0);
  var k1 = readU32BE(key, 4);
  var k2 = readU32BE(key, 8);
  var k3 = readU32BE(key, 12);
  var delta = 0xb7e15163;
  var out = new Uint8Array(data.length);
  for (var offset = 0; offset < data.length; offset += 8) {
    var v0 = readU32BE(data, offset);
    var v1 = readU32BE(data, offset + 4);
    var sum = Math.imul(delta, 32) >>> 0;
    for (var round = 0; round < 32; round++) {
      var mix1 =
        ((((v0 << 5) >>> 0) + k2) ^ ((v0 + sum) >>> 0) ^ ((v0 >>> 3) + k3)) >>> 0;
      v1 = (v1 - mix1) >>> 0;
      var mix0 =
        ((((v1 << 5) >>> 0) + k0) ^ ((v1 + sum) >>> 0) ^ ((v1 >>> 3) + k1)) >>> 0;
      v0 = (v0 - mix0) >>> 0;
      sum = (sum - delta) >>> 0;
    }
    writeU32BE(out, offset, v0);
    writeU32BE(out, offset + 4, v1);
  }
  var pad = out[out.length - 1];
  if (pad < 1 || pad > 8 || pad > out.length) throw new Error("bad TEA pad");
  return out.subarray(0, out.length - pad);
}

var CHACHA_CONSTS = (function () {
  var bytes = toBytes("mAgic CHACha ROu");
  return [
    readU32LE(bytes, 0),
    readU32LE(bytes, 4),
    readU32LE(bytes, 8),
    readU32LE(bytes, 12)
  ];
})();

function rotl32(value, shift) {
  return ((value << shift) | (value >>> (32 - shift))) >>> 0;
}

function chachaQuarter(s, a, b, c, d) {
  s[a] = (s[a] + s[b]) >>> 0;
  s[d] = rotl32(s[d] ^ s[a], 15);
  s[c] = (s[c] + s[d]) >>> 0;
  s[b] = rotl32(s[b] ^ s[c], 11);
  s[a] = (s[a] + s[b]) >>> 0;
  s[d] = rotl32(s[d] ^ s[a], 9);
  s[c] = (s[c] + s[d]) >>> 0;
  s[b] = rotl32(s[b] ^ s[c], 6);
}

function magicChaCha20(data, key) {
  var initial = new Uint32Array(16);
  var s = new Uint32Array(16);
  var keyStream = new Uint8Array(64);
  var i;
  initial[0] = CHACHA_CONSTS[0];
  initial[1] = CHACHA_CONSTS[1];
  initial[2] = CHACHA_CONSTS[2];
  initial[3] = CHACHA_CONSTS[3];
  for (i = 0; i < 8; i++) initial[4 + i] = readU32LE(key, i * 4);
  initial[13] = readU32LE(key, 32);
  initial[14] = readU32LE(key, 36);
  initial[15] = readU32LE(key, 40);
  var out = new Uint8Array(data.length);
  var counter = 1;
  for (var offset = 0; offset < data.length; offset += 64) {
    initial[12] = counter >>> 0;
    for (i = 0; i < 16; i++) s[i] = initial[i];
    for (var round = 0; round < 10; round++) {
      chachaQuarter(s, 0, 4, 8, 12);
      chachaQuarter(s, 1, 5, 9, 13);
      chachaQuarter(s, 2, 6, 10, 14);
      chachaQuarter(s, 3, 7, 11, 15);
      chachaQuarter(s, 0, 5, 10, 15);
      chachaQuarter(s, 1, 6, 11, 12);
      chachaQuarter(s, 2, 7, 8, 13);
      chachaQuarter(s, 3, 4, 9, 14);
    }
    for (var word = 0; word < 16; word++) {
      var value = (s[word] + initial[word]) >>> 0;
      keyStream[word * 4] = value & 0xff;
      keyStream[word * 4 + 1] = (value >>> 8) & 0xff;
      keyStream[word * 4 + 2] = (value >>> 16) & 0xff;
      keyStream[word * 4 + 3] = (value >>> 24) & 0xff;
    }
    var limit = Math.min(64, data.length - offset);
    for (i = 0; i < limit; i++) out[offset + i] = data[offset + i] ^ keyStream[i];
    counter++;
  }
  return out;
}

var BF_TABLE_B64 =
  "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";

var bfP0 = null;
var bfS0 = null;

function ensureBlowfishTables() {
  if (bfP0) return;
  var raw = host.base64Decode(BF_TABLE_B64);
  bfP0 = new Uint32Array(18);
  var i;
  for (i = 0; i < 18; i++) bfP0[i] = readU32LE(raw, i * 4);
  bfS0 = [];
  for (var table = 0; table < 4; table++) {
    var box = new Uint32Array(256);
    var base = 72 + table * 1024;
    for (i = 0; i < 256; i++) box[i] = readU32LE(raw, base + i * 4);
    bfS0.push(box);
  }
}

function blowfishF(sboxes, x) {
  return (
    ((((sboxes[0][(x >>> 24) & 0xff] + sboxes[1][(x >>> 16) & 0xff]) >>> 0) ^
      sboxes[2][(x >>> 8) & 0xff]) +
      sboxes[3][x & 0xff]) >>>
    0
  );
}

function blowfishEncryptBlock(p, sboxes, st) {
  var left = st[0];
  var right = st[1];
  var temporary;
  for (var round = 0; round < 16; round++) {
    left = (left ^ p[round]) >>> 0;
    right = (right ^ blowfishF(sboxes, left)) >>> 0;
    temporary = left;
    left = right;
    right = temporary;
  }
  temporary = left;
  left = right;
  right = temporary;
  right = (right ^ p[16]) >>> 0;
  left = (left ^ p[17]) >>> 0;
  st[0] = left;
  st[1] = right;
}

function blowfishDecryptBlock(p, sboxes, st) {
  var left = st[0];
  var right = st[1];
  var temporary;
  for (var round = 17; round >= 2; round--) {
    left = (left ^ p[round]) >>> 0;
    right = (right ^ blowfishF(sboxes, left)) >>> 0;
    temporary = left;
    left = right;
    right = temporary;
  }
  temporary = left;
  left = right;
  right = temporary;
  right = (right ^ p[1]) >>> 0;
  left = (left ^ p[0]) >>> 0;
  st[0] = left;
  st[1] = right;
}

function expandBlowfishSchedule(key) {
  ensureBlowfishTables();
  var p = new Uint32Array(bfP0);
  var sboxes = [];
  var i;
  for (i = 0; i < 4; i++) sboxes.push(new Uint32Array(bfS0[i]));
  var keyIndex = 0;
  for (i = 0; i < 18; i++) {
    var word = 0;
    for (var byte = 0; byte < 4; byte++) {
      word = ((word << 8) | key[keyIndex]) >>> 0;
      keyIndex = (keyIndex + 1) % key.length;
    }
    p[i] = (p[i] ^ word) >>> 0;
  }
  var st = [0, 0];
  for (i = 0; i < 18; i += 2) {
    blowfishEncryptBlock(p, sboxes, st);
    p[i] = st[0];
    p[i + 1] = st[1];
  }
  for (var table = 0; table < 4; table++) {
    for (i = 0; i < 256; i += 2) {
      blowfishEncryptBlock(p, sboxes, st);
      sboxes[table][i] = st[0];
      sboxes[table][i + 1] = st[1];
    }
  }
  return { p: p, sboxes: sboxes };
}

function decryptBlowfishData(data, schedule) {
  var p = schedule.p;
  var sboxes = schedule.sboxes;
  var out = new Uint8Array(data.length);
  var st = [0, 0];
  for (var offset = 0; offset < data.length; offset += 8) {
    st[0] = readU32BE(data, offset);
    st[1] = readU32BE(data, offset + 4);
    blowfishDecryptBlock(p, sboxes, st);
    writeU32BE(out, offset, st[0]);
    writeU32BE(out, offset + 4, st[1]);
  }
  var pad = out[out.length - 1];
  if (pad < 1 || pad > 8 || pad > out.length) throw new Error("bad BF pad");
  return out.subarray(0, out.length - pad);
}

function validateBlowfish(data, key) {
  ensureBlowfishTables();
  if (data.length % 8 !== 0) throw new Error("bad BF block length");
  if (!key.length) throw new Error("empty BF key");
}

function magicBlowfishDecrypt(data, key) {
  validateBlowfish(data, key);
  // Chunked payloads decrypt many blocks with the same key; expanding the
  // Blowfish schedule (521 block encryptions) per chunk dominates the cost.
  var keyHex = hexOf(key);
  if (!state.bfScheduleCache || state.bfScheduleCache.keyHex !== keyHex) {
    state.bfScheduleCache = { keyHex: keyHex, schedule: expandBlowfishSchedule(key) };
  }
  return decryptBlowfishData(data, state.bfScheduleCache.schedule);
}

var WIRE_MASK_LABEL = toBytes("wire-code-mask");
var INTEGRITY_LABEL = toBytes("payload-integrity");

function v3Encrypt(secret, plainBytes) {
  var secretBytes = toBytes(secret);
  var nowSec = Math.floor(Date.now() / 1000);
  var slot = Math.floor(nowSec / (CFG.WIRE_MASK_SLOT_SECONDS || 3600));
  var slotBe = writeU64BE(slot);
  var wireMask = hmacSha256(secretBytes, concatBytes([slotBe, WIRE_MASK_LABEL]));
  var obfuscated = new Uint8Array([1, 0xe4 ^ wireMask[0]]);
  var key = host.randomBytes(8);
  if (key.length !== 8) throw new Error("V3 MagicXOR key must be 8 bytes");
  var keySerialized = new Uint8Array(10);
  keySerialized[0] = 0;
  keySerialized[1] = 8;
  keySerialized.set(key, 2);
  var ciphertext = magicXorEncrypt(plainBytes, key);
  var header = new Uint8Array(13 + obfuscated.length + keySerialized.length);
  header[0] = 3;
  header[1] = 0;
  header.set(slotBe, 2);
  header[10] = obfuscated.length;
  header.set(obfuscated, 11);
  header[11 + obfuscated.length] = (keySerialized.length >>> 8) & 0xff;
  header[12 + obfuscated.length] = keySerialized.length & 0xff;
  header.set(keySerialized, 13 + obfuscated.length);
  var body = concatBytes([header, ciphertext]);
  var mac = hmacSha256(secretBytes, concatBytes([INTEGRITY_LABEL, body]));
  return concatBytes([body, mac]);
}

function decryptAlgo(algo, data, key) {
  if (algo === 130) return magicBase64Decode(data);
  if (!key || key.length === 0) throw new Error("V3 key missing");
  if (algo === 228) return magicXorDecrypt(data, key);
  if (algo === 25) return magicRc4(data, key);
  if (algo === 154) {
    if (key.length < 16 || data.length % 8 !== 0) throw new Error("bad TEA key/data");
    return magicTeaDecrypt(data, key);
  }
  if (algo === 59) {
    if (key.length < 44) throw new Error("bad ChaCha key");
    return magicChaCha20(data, key);
  }
  if (algo === 117) return magicBlowfishDecrypt(data, key);
  throw new Error("unknown cipher 0x" + algo.toString(16));
}

function v3Decrypt(secret, payload) {
  if (!payload || payload.length < 48) throw new Error("short v3 payload");
  var secretBytes = toBytes(secret);
  var body = payload.subarray(0, payload.length - 32);
  var mac = payload.subarray(payload.length - 32);
  var calculated = hmacSha256(secretBytes, concatBytes([INTEGRITY_LABEL, body]));
  if (!bytesEqual(calculated, mac)) throw new Error("V3 HMAC mismatch");
  if (body[0] !== 3) throw new Error("bad V3 ver " + body[0]);
  var chunked = (body[1] & 1) !== 0;
  var slotBe = body.subarray(2, 10);
  var obfuscatedLength = body[10];
  if (obfuscatedLength < 2 || 13 + obfuscatedLength > body.length) {
    throw new Error("bad V3 header");
  }
  var obfuscated = body.subarray(11, 11 + obfuscatedLength);
  var wireMask = hmacSha256(secretBytes, concatBytes([slotBe, WIRE_MASK_LABEL]));
  var algorithmCount = obfuscated[0];
  if (algorithmCount < 1 || algorithmCount > obfuscatedLength - 1) {
    throw new Error("bad V3 algorithm count");
  }
  var algorithms = [];
  var index;
  for (index = 1; index < obfuscatedLength && algorithms.length < algorithmCount; index++) {
    algorithms.push(obfuscated[index] ^ wireMask[(index - 1) & 31]);
  }
  var keyLength = readU16BE(body, 11 + obfuscatedLength);
  if (13 + obfuscatedLength + keyLength > body.length) {
    throw new Error("bad V3 key length");
  }
  var keyBytes = body.subarray(13 + obfuscatedLength, 13 + obfuscatedLength + keyLength);
  var keys = [];
  var position = 0;
  while (position + 2 <= keyBytes.length && keys.length < algorithmCount) {
    var currentLength = readU16BE(keyBytes, position);
    position += 2;
    if (position + currentLength > keyBytes.length) {
      throw new Error("bad V3 key entry");
    }
    keys.push(keyBytes.subarray(position, position + currentLength));
    position += currentLength;
  }
  if (keys.length !== algorithmCount) throw new Error("V3 key missing");
  var ciphertext = body.subarray(13 + obfuscatedLength + keyLength);
  if (ciphertext.length === 0) throw new Error("empty V3 ciphertext");

  function decryptBuffer(buffer) {
    var current = buffer;
    for (var i = algorithms.length - 1; i >= 0; i--) {
      var algo = algorithms[i];
      var key = keys[i];
      if (!key) throw new Error("V3 key missing");
      if (algo === 117) validateBlowfish(current, key);
      current = decryptAlgo(algo, current, key);
    }
    return current;
  }

  if (!chunked) return decryptBuffer(ciphertext);
  if (
    ciphertext.length < 12 ||
    ciphertext[0] !== 0x45 ||
    ciphertext[1] !== 0x43 ||
    ciphertext[2] !== 0x53 ||
    ciphertext[3] !== 0x4d
  ) {
    throw new Error("bad ECSM magic");
  }
  var chunkCount = readU32BE(ciphertext, 8);
  if (chunkCount < 1 || chunkCount > 100000 || 12 + chunkCount * 4 > ciphertext.length) {
    throw new Error("bad ECSM chunk count");
  }
  var parts = [];
  var offset = 12;
  for (var chunk = 0; chunk < chunkCount; chunk++) {
    if (offset + 4 > ciphertext.length) throw new Error("truncated ECSM chunk");
    var length = readU32BE(ciphertext, offset);
    offset += 4;
    if (offset + length > ciphertext.length) throw new Error("truncated ECSM chunk");
    parts.push(decryptBuffer(ciphertext.subarray(offset, offset + length)));
    offset += length;
  }
  return concatBytes(parts);
}

/* ==================== 设备与引导密钥 ==================== */

function getDeviceId() {
  if (state.deviceId) return state.deviceId;
  var stored = "";
  try {
    stored = trim(host.loadState(KV.DID) || "");
  } catch (e) {
    stored = "";
  }
  if (!/^android-[0-9a-f]{16}$/.test(stored)) {
    stored = "android-" + hexOf(host.randomBytes(8));
    try {
      host.saveState(KV.DID, stored);
    } catch (e) {
      host.log("jcy 保存设备标识失败: " + e.message);
    }
  }
  state.deviceId = stored;
  return stored;
}

function deriveDeviceSecret(masterSecret) {
  var deviceId = getDeviceId();
  return hexOf(hmacSha256(toBytes(masterSecret), toBytes("device:" + deviceId)));
}

function loadSecrets() {
  if (state.secretsLoaded && state.masterSecret && state.signSecret && state.deviceSecret) return;
  var cached = readCacheJson(KV.BOOT);
  if (cached && text(cached.masterSecret) && text(cached.signSecret)) {
    state.masterSecret = text(cached.masterSecret);
    state.signSecret = text(cached.signSecret);
  } else {
    state.masterSecret = CFG.DEFAULT_MASTER_SECRET;
    state.signSecret = CFG.DEFAULT_SIGN_SECRET;
  }
  state.deviceSecret = deriveDeviceSecret(state.masterSecret);
  state.secretsLoaded = true;
}

function decryptBootstrapJpeg(jpegBytes, nowSec) {
  var start = -1;
  for (var i = jpegBytes.length - 40; i >= 0; i--) {
    if (
      jpegBytes[i] === 0x89 &&
      jpegBytes[i + 1] === 0x50 &&
      jpegBytes[i + 2] === 0x43 &&
      jpegBytes[i + 3] === 0x47
    ) {
      start = i;
      break;
    }
  }
  if (start < 0) return null;
  var payloadLength = readU32BE(jpegBytes, start + 4);
  var ivOffset = start + 8;
  var cipherOffset = ivOffset + 16;
  var macOffset = cipherOffset + payloadLength;
  if (macOffset + 32 > jpegBytes.length) return null;
  var iv = jpegBytes.subarray(ivOffset, cipherOffset);
  var ciphertext = jpegBytes.subarray(cipherOffset, macOffset);
  var mac = jpegBytes.subarray(macOffset, macOffset + 32);
  var ivCipher = jpegBytes.subarray(ivOffset, macOffset);
  var rootKey = bytesOfHex(CFG.BOOT_ROOT_KEY_HEX);
  var currentSlot = Math.floor(nowSec / CFG.BOOTSTRAP_SLOT_SECONDS);
  var slots = [currentSlot, currentSlot - 1, currentSlot + 1];
  for (var s = 0; s < slots.length; s++) {
    try {
      var derived = hmac("SHA-512", rootKey, toBytes("bootstrap:" + CFG.APP_ID + ":" + slots[s]));
      if (derived.length < 64) continue;
      var encryptionKey = derived.subarray(0, 32);
      var macKey = derived.subarray(32, 64);
      var calculatedMac = hmacSha256(macKey, ivCipher);
      if (!bytesEqual(calculatedMac, mac)) continue;
      var plain = pkcs7Unpad(host.aesCbcDecrypt(encryptionKey, iv, ciphertext));
      var parsed = parseJson(fromBytes(plain));
      if (!parsed) continue;
      var masterSecret = text(parsed.masterSecret);
      var signSecret = text(parsed.signSecret);
      if (masterSecret && signSecret) return { masterSecret: masterSecret, signSecret: signSecret };
    } catch (e) {
      host.log("jcy bootstrap slot 解密失败: " + e.message);
    }
  }
  return null;
}

function isPublicHostName(hostName) {
  var name = trim(hostName).toLowerCase();
  if (!name || name === "localhost") return false;
  if (/\.(local|internal|lan|home)$/.test(name)) return false;
  var ipv4 = name.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    var a = Number(ipv4[1]);
    var b = Number(ipv4[2]);
    if (a > 255 || b > 255 || Number(ipv4[3]) > 255 || Number(ipv4[4]) > 255) return false;
    // Reject loopback, private, link-local, CGNAT, multicast and reserved
    // ranges: address resolution must never point the module at the LAN.
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 169 && b === 254) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    return true;
  }
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(name);
}

function endpointToBase(raw) {
  if (typeof raw === "string") {
    var clean = trim(raw).replace(/\/+$/, "");
    var match = clean.match(/^(https?):\/\/([^\/@\s:?#]+)(?::(\d{1,5}))?(\/[^^\s]*)?$/i);
    if (!match || !isPublicHostName(match[2])) return "";
    var stringPort = match[3] ? Number(match[3]) : 0;
    if (stringPort > 65535) return "";
    return clean;
  }
  if (!isRecord(raw)) return "";
  if (typeof raw.url === "string") return endpointToBase(raw.url);
  var protocol = trim(raw.protocol).toLowerCase();
  if (protocol !== "http" && protocol !== "https") return "";
  var hostValue = trim(raw.host !== undefined && raw.host !== null ? raw.host : raw.ip);
  if (!hostValue) return "";
  var hostOnly = hostValue
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "");
  if (!isPublicHostName(hostOnly)) return "";
  var port = Number(raw.port);
  if (raw.port !== undefined && raw.port !== null && raw.port !== "") {
    if (!isFinite(port) || Math.floor(port) !== port || port < 1 || port > 65535) return "";
  }
  var includePort =
    isFinite(port) &&
    port > 0 &&
    !(protocol === "http" && port === 80) &&
    !(protocol === "https" && port === 443);
  return protocol + "://" + hostOnly + (includePort ? ":" + port : "");
}

function hostOfBase(base) {
  return base.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").replace(/:\d+$/, "");
}

function registerDynamicHosts(hosts) {
  if (typeof host.setDynamicHosts !== "function") return;
  var names = [];
  for (var i = 0; i < hosts.length; i++) {
    var h = hostOfBase(hosts[i]).toLowerCase();
    if (!h || /^\d+\.\d+\.\d+\.\d+$/.test(h)) continue;
    if (names.indexOf(h) < 0) names.push(h);
  }
  if (names.length > 8) names = names.slice(0, 8);
  if (!names.length) return;
  try {
    host.setDynamicHosts(names);
  } catch (e) {
    host.log("jcy 动态域名注册失败: " + e.message);
  }
}

// Last-good host is tried first (single-line reuse); a failed host cools
// down for HOST_COOLDOWN_MS and drops to the tail. Persisted so a cold
// start does not re-hit dead hosts first. Cooled hosts are still tried
// when everything else fails (or everything is cooled).
function loadHostHealth() {
  if (state.hostHealth) return state.hostHealth;
  var cached = readCacheJson(KV.HOST_HEALTH);
  var health = { good: "", cool: {} };
  if (isRecord(cached)) {
    if (typeof cached.good === "string") health.good = cached.good;
    if (isRecord(cached.cool)) {
      var nowMs = Date.now();
      for (var base in cached.cool) {
        var until = Number(cached.cool[base]);
        if (isFinite(until) && until > nowMs) health.cool[base] = until;
      }
    }
  }
  state.hostHealth = health;
  return health;
}

function saveHostHealth() {
  writeCacheJson(KV.HOST_HEALTH, state.hostHealth, CFG.LEARNED_HOSTS_TTL_MS);
}

function markHostGood(base) {
  var health = loadHostHealth();
  if (health.good === base && !health.cool[base]) return;
  health.good = base;
  delete health.cool[base];
  saveHostHealth();
}

function markHostBad(base) {
  var health = loadHostHealth();
  health.cool[base] = Date.now() + CFG.HOST_COOLDOWN_MS;
  saveHostHealth();
}

function orderHosts(hosts) {
  var health = loadHostHealth();
  var nowMs = Date.now();
  var ready = [];
  var cooled = [];
  for (var i = 0; i < hosts.length; i++) {
    var until = Number(health.cool[hosts[i]]);
    if (isFinite(until) && until > nowMs) cooled.push(hosts[i]);
    else ready.push(hosts[i]);
  }
  var goodAt = ready.indexOf(health.good);
  if (goodAt > 0) {
    ready.splice(goodAt, 1);
    ready.unshift(health.good);
  }
  return ready.concat(cooled);
}

function withDefaultHosts(hosts) {
  var out = [];
  var all = asArray(hosts).concat(CFG.DEFAULT_HOSTS);
  for (var i = 0; i < all.length; i++) {
    if (all[i] && out.indexOf(all[i]) < 0) out.push(all[i]);
  }
  return out.slice(0, 8);
}

// Hosts learned from address resolution are kept for 30 days as a last
// fallback tier, behind fresh resolve results and the default hosts.
function readLearnedHosts() {
  var cached = readCacheJson(KV.LEARNED_HOSTS);
  var out = [];
  if (Array.isArray(cached)) {
    for (var i = 0; i < cached.length && out.length < 6; i++) {
      var base = endpointToBase(cached[i]);
      if (base && out.indexOf(base) < 0) out.push(base);
    }
  }
  return out;
}

function rememberLearnedHosts(hosts) {
  var merged = [];
  var all = asArray(hosts).concat(readLearnedHosts());
  for (var i = 0; i < all.length && merged.length < 12; i++) {
    var base = endpointToBase(all[i]);
    if (base && merged.indexOf(base) < 0) merged.push(base);
  }
  if (merged.length > 0) {
    writeCacheJson(KV.LEARNED_HOSTS, merged, CFG.LEARNED_HOSTS_TTL_MS);
  }
}

function resolveHosts() {
  var nodes = CFG.ADDR_NODES;
  for (var i = 0; i < nodes.length; i++) {
    try {
      var url =
        nodes[i] +
        "/api/v1/resolve?app_id=" +
        encodeURIComponent(CFG.ADDR_APP_ID);
      var resp = host.fetch({
        url: url,
        method: "GET",
        headers: { "User-Agent": CFG.UA_API, Accept: "application/json" },
        timeoutMs: CFG.RESOLVE_TIMEOUT_MS
      });
      var parsed = parseJson(typeof resp.body === "string" ? resp.body : fromBytes(resp.body));
      if (!parsed) continue;
      var data = asRecord(parsed.data);
      var endpoints = asRecord(data.endpoints);
      var list = endpoints.polyvision;
      if (!Array.isArray(list)) continue;
      var out = [];
      for (var j = 0; j < list.length && out.length < 6; j++) {
        var base = endpointToBase(list[j]);
        if (base && out.indexOf(base) < 0) out.push(base);
      }
      if (out.length > 0) {
        state.hosts = withDefaultHosts(out);
        writeCacheJson(KV.HOSTS, out, CFG.HOSTS_CACHE_TTL_MS);
        rememberLearnedHosts(out);
        registerDynamicHosts(out);
        return getHosts();
      }
    } catch (e) {
      host.log("jcy 寻址节点失败: " + e.message);
    }
  }
  return getHosts();
}

function getHosts() {
  var primary = [];
  if (state.hosts && state.hosts.length > 0) {
    primary = state.hosts;
  } else {
    var cached = readCacheJson(KV.HOSTS);
    if (Array.isArray(cached)) {
      for (var i = 0; i < cached.length && primary.length < 6; i++) {
        var base = endpointToBase(cached[i]);
        if (base && primary.indexOf(base) < 0) primary.push(base);
      }
    }
    if (primary.length > 0) registerDynamicHosts(primary);
  }
  var combined = [];
  var tiers = primary.concat(CFG.DEFAULT_HOSTS).concat(readLearnedHosts());
  for (var j = 0; j < tiers.length && combined.length < 12; j++) {
    if (tiers[j] && combined.indexOf(tiers[j]) < 0) combined.push(tiers[j]);
  }
  state.hosts = combined;
  return orderHosts(combined);
}

function refreshBootstrap() {
  var nowMs = Date.now();
  if (nowMs - state.lastRefreshAt < 20000) return false;
  state.lastRefreshAt = nowMs;
  var hosts = resolveHosts();
  for (var i = 0; i < hosts.length; i++) {
    try {
      var url =
        hosts[i] +
        "/api/v1/app/client/auth/bootstrap.jpg?appId=" +
        encodeURIComponent(CFG.APP_ID) +
        "&sv=" +
        CFG.BOOT_SV +
        "&_t=" +
        Math.floor(nowMs / 1000);
      var resp = host.fetch({
        url: url,
        method: "GET",
        headers: {
          "User-Agent": CFG.UA_API,
          "X-App-Id": CFG.APP_ID,
          "X-Platform": "android"
        },
        binary: true,
        timeoutMs: CFG.BOOTSTRAP_TIMEOUT_MS
      });
      var raw = resp.body;
      if (!raw || raw.length === 0) {
        markHostBad(hosts[i]);
        continue;
      }
      var secrets = decryptBootstrapJpeg(raw, Math.floor(nowMs / 1000));
      if (!secrets) continue;
      state.masterSecret = secrets.masterSecret;
      state.signSecret = secrets.signSecret;
      state.deviceSecret = deriveDeviceSecret(secrets.masterSecret);
      state.secretsLoaded = true;
      markHostGood(hosts[i]);
      writeCacheJson(KV.BOOT, secrets, CFG.BOOTSTRAP_CACHE_TTL_MS);
      host.log("jcy 引导密钥已更新");
      return true;
    } catch (e) {
      markHostBad(hosts[i]);
      host.log("jcy 引导密钥刷新失败: " + e.message);
    }
  }
  return false;
}

/* ==================== 业务 API ==================== */

function hasEncryptedHeader(headers) {
  if (!headers) return false;
  for (var name in headers) {
    if (name.toLowerCase() === "x-encrypted") {
      var value = headers[name];
      if (Array.isArray(value)) return value.length > 0 && !!value[0];
      return !!value;
    }
  }
  return false;
}

function apiCallRaw(path, payload) {
  loadSecrets();
  var plainBytes = toBytes(JSON.stringify(payload || {}));
  var hosts = getHosts();
  var refreshed = false;
  var lastErrorResponse = null;
  for (var attempt = 0; attempt < 2; attempt++) {
    for (var offset = 0; offset < hosts.length; offset++) {
      var base = hosts[offset];
      try {
        var encrypted = v3Encrypt(state.deviceSecret, plainBytes);
        var timestamp = String(Date.now());
        var nonce = hexOf(host.randomBytes(16));
        var signature = hexOf(host.md5(toBytes(timestamp + nonce + CFG.APP_ID + state.signSecret)));
        var headers = {
          "User-Agent": CFG.UA_API,
          "Content-Type": "application/octet-stream",
          Accept: "application/json",
          "X-App-Id": CFG.APP_ID,
          "X-Platform": "android",
          "X-Device-Id": getDeviceId(),
          "X-Timestamp": timestamp,
          "X-Nonce": nonce,
          "X-Signature": signature
        };
        var resp = host.fetch({
          url: base + path,
          method: "POST",
          headers: headers,
          body: encrypted,
          binary: true,
          timeoutMs: CFG.API_TIMEOUT_MS
        });
        var httpStatus = Number(resp.status || resp.statusCode || 0);
        if (httpStatus === 429 || httpStatus >= 500) {
          markHostBad(base);
          host.log("jcy 接口失败 " + path + " " + base.replace(/^https?:\/\//i, "") + ": HTTP " + httpStatus);
          continue;
        }
        var raw = resp.body;
        if (!raw || raw.length === 0) {
          markHostBad(base);
          continue;
        }
        var responseBytes;
        if (hasEncryptedHeader(resp.headers) || raw[0] === 0x03) {
          responseBytes = v3Decrypt(state.deviceSecret, raw);
        } else {
          responseBytes = raw;
        }
        var parsed = parseJson(fromBytes(responseBytes));
        if (!isRecord(parsed)) {
          markHostBad(base);
          continue;
        }
        if (parsed.code === 200 || parsed.success === true) {
          markHostGood(base);
          return parsed;
        }
        if (parsed.code === 403 && !parsed.data) {
          // Host answered; the problem is auth, not connectivity.
          markHostGood(base);
          lastErrorResponse = parsed;
          break;
        }
        // Business errors (including 4032/4205 playback codes) are the
        // same on every host. Server-side and rate-limit codes may be
        // host-specific, so keep trying the remaining hosts and the
        // bootstrap refresh for those.
        var code = Number(parsed.code);
        if (code > 0 && [408, 429, 500, 502, 503, 504].indexOf(code) < 0) {
          markHostGood(base);
          return parsed;
        }
        markHostBad(base);
        lastErrorResponse = parsed;
        host.log("jcy 接口失败 " + path + " " + base.replace(/^https?:\/\//i, "") + ": code " + parsed.code);
      } catch (e) {
        markHostBad(base);
        host.log("jcy 接口失败 " + path + " " + base.replace(/^https?:\/\//i, "") + ": " + e.message);
      }
    }
    if (refreshed) break;
    refreshed = true;
    refreshBootstrap();
    hosts = getHosts();
  }
  return lastErrorResponse;
}

function apiCall(path, payload) {
  var response = apiCallRaw(path, payload);
  if (!response) return null;
  if (response.code === 200 || response.success === true) {
    return response.data === undefined || response.data === null ? {} : response.data;
  }
  return null;
}

/* ==================== 数据映射 ==================== */

function absolutePic(pic) {
  var url = trim(pic);
  if (!url || /[\s\u0000-\u001f]/.test(url)) return "";
  if (url.indexOf("//") === 0) url = "https:" + url;
  if (!/^https?:\/\/[^\/@\s]+/i.test(url)) return "";
  return url;
}

function fixCoverUrl(pic, fallbackPic) {
  var url = absolutePic(pic) || absolutePic(fallbackPic);
  if (!url) return "";
  url = url.replace(/^http:\/\//i, "https://");
  // Douban covers (common in 韩国动漫/电视剧/更多精彩） hotlink-block
  // with HTTP 418 on img2/img3/img9 unless the referer is douban.com,
  // which the host does not send; img1 serves the same files without
  // the check (verified 2026-12-27, all UA variants). The old rewrite
  // to img9 picked a blocked mirror, so those covers showed blank.
  url = url.replace(/^(https:\/\/)img\d+\.doubanio\.com\//i, "$1img1.doubanio.com/");
  return url;
}

// Category-visibility check only. (An adult-keyword blocklist used to
// live here; removed 2026-12-27 after verifying the API carries no
// adult section or items -- it only false-positived on normal anime
// whose titles contain words like 成人/写真.)
// allowDynamic: inside a probed dynamic section （电影/电视剧/更多精彩/
// 综艺 etc.) and on the detail page, items from those sections are
// watchable. Search/home keep the strict default, so dynamic-section
// items never surface there.
function isAnimeSafe(raw, allowDynamic) {
  if (!isRecord(raw)) return false;
  if (allowDynamic) return true;
  var category = normalizeCategoryName(raw.categoryName);
  return !(category && CFG.DYNAMIC_CAT_RE.test(category));
}

function formatRemarks(raw) {
  var schedule = trim(raw.updateSchedule || raw.customText || raw.updateDesc || "");
  if (schedule) {
    var separator = schedule.indexOf("|");
    if (separator > 0) {
      var episodePart = trim(schedule.substring(0, separator));
      if (/^\d+$/.test(episodePart)) return "更新至" + episodePart + "集";
      return episodePart;
    }
    if (/^\d+全$/.test(schedule)) return "全" + schedule.replace("全", "") + "集";
    return schedule.length > 10 ? schedule.substring(0, 10) : schedule;
  }
  var current = Number(raw.currentEpisodes || 0);
  var total = Number(raw.totalEpisodes || 0);
  if (raw.isFinished === 1 && (current > 0 || total > 0)) return "全" + (current || total) + "集";
  if (current > 0) return "更新至" + current + "集";
  return trim(raw.quality || raw.coverBadge || "");
}

function cardFromRaw(raw, allowDynamic) {
  if (!isAnimeSafe(raw, allowDynamic)) return null;
  var item = asRecord(raw);
  var id = trim(item.id !== undefined && item.id !== null && item.id !== "" ? item.id : item.videoId);
  var name = trim(item.title || item.videoName || "");
  if (!id || !name) return null;
  var current = Number(item.currentEpisodes || item.totalEpisodes || 0);
  return {
    id: id,
    name: name,
    pic: fixCoverUrl(item.coverUrl, item.posterUrl),
    // Normalized: the host derives extra header tabs from item
    // category values in its library cache, deduped by exact name,
    // so a traditional value here resurrects a duplicate trad tab
    // next to the simplified remote category (seen 2026-12-27).
    type: normalizeCategoryName(item.categoryName || "动漫"),
    year: item.year && Number(item.year) > 0 ? String(item.year) : "",
    remarks: formatRemarks(item),
    desc: trim(item.description || ""),
    totalEpisode: current,
    tags: uniqueStrings(
      [trim(item.categoryName), item.year ? String(item.year) : "", trim(item.area)]
        .concat(splitCsv(item.tags || item.types))
        .filter(function (v) { return !!v; })
        .map(normalizeCategoryName)
    )
  };
}

function mapCardList(list, allowDynamic) {
  if (!Array.isArray(list)) return [];
  var out = [];
  var seen = {};
  for (var i = 0; i < list.length; i++) {
    var card = cardFromRaw(list[i], allowDynamic);
    if (!card || seen[card.id]) continue;
    seen[card.id] = true;
    out.push(card);
  }
  return out;
}

function dramaFromCard(card) {
  var title = card.name || card.id;
  var drama = {
    id: host.dramaId(card.id),
    source: host.source,
    sourceId: card.id,
    title: title,
    name: title,
    desc: card.desc || "",
    intro: card.desc || "",
    cover: card.pic || "",
    coverUrl: card.pic || "",
    pic: card.pic || "",
    category: card.type || "",
    categoryName: card.type || "",
    remark: card.remarks || "",
    badge: card.remarks || "",
    totalEpisode: card.totalEpisode || 0,
    tags: card.tags || []
  };
  if (card.year) drama.year = card.year;
  return drama;
}

/* ==================== 分类与目录 ==================== */

// One entry per category: normalize
// names to simplified, and dedupe simp/trad twins of the same category
// (same id or different ids), preferring the entry that was already
// simplified. Applied to API results, the fallback map and cached
// lists alike, so a stale cache cannot resurrect a traditional twin.
// Dynamic (non-anime) sections are kept only when their id is in
// keepDynamicIds, i.e. a probe found watchable items in them.
function cleanCategories(list, keepDynamicIds) {
  var result = [];
  var indexByName = {};
  var wasSimplified = {};
  var seenIds = {};
  for (var i = 0; i < list.length; i++) {
    var item = asRecord(list[i]);
    var id = trim(item.id);
    var rawName = trim(item.name);
    var name = normalizeCategoryName(rawName);
    if (!id || !name) continue;
    if (CFG.DYNAMIC_CAT_RE.test(name) && (!keepDynamicIds || !keepDynamicIds[id])) continue;
    var simplified = rawName === name;
    if (indexByName[name] === undefined) {
      if (seenIds[id]) continue;
      seenIds[id] = true;
      indexByName[name] = result.length;
      wasSimplified[name] = simplified;
      result.push({ id: id, name: name });
    } else if (simplified && !wasSimplified[name] && !seenIds[id]) {
      delete seenIds[result[indexByName[name]].id];
      seenIds[id] = true;
      result[indexByName[name]].id = id;
      wasSimplified[name] = true;
    }
  }
  return result;
}

function fallbackCategories() {
  var entries = [];
  for (var title in CFG.DEFAULT_CAT_MAP) {
    entries.push({ id: CFG.DEFAULT_CAT_MAP[title], name: title });
  }
  return cleanCategories(entries);
}

// Probe results for dynamic sections: {entries: {id: {name, visible,
// at}}}. Kept a week in the host cache so the last verdict survives
// as a fallback; freshness is judged by `at` against the probe TTL
// (same 6h cycle as the category cache).
function readCatProbe() {
  var probe = readCacheJson(KV.CAT_PROBE);
  if (!isRecord(probe) || !isRecord(probe.entries)) return { entries: {} };
  return probe;
}

function dynamicKeepIds(probe) {
  var keep = {};
  for (var id in probe.entries) {
    if (isRecord(probe.entries[id]) && probe.entries[id].visible) keep[id] = true;
  }
  return keep;
}

// A dynamic section shows only if its first page holds at least one
// item that would actually be visible inside it: 电影 filled with
// real films appears, and 更多精彩 holding 电视剧/综艺 items appears
// too, since those are themselves dynamic sections whose items are
// watchable there. Probe failure keeps the last verdict, or hides
// the section when there is none.
function probeDynamicCategory(entry, probe) {
  var existing = isRecord(probe.entries[entry.id]) ? probe.entries[entry.id] : null;
  if (existing && Date.now() - Number(existing.at || 0) < CFG.DYNAMIC_CAT_PROBE_TTL_MS) {
    return !!existing.visible;
  }
  var list = apiCall("/api/v1/app/client/video/categoryList", {
    pageIndex: 1,
    pageSize: 50,
    categoryId: entry.id,
    filters: [],
    sort: "",
    billing: ""
  });
  if (!list) {
    if (!existing) probe.entries[entry.id] = { name: entry.name, visible: false, at: 0 };
    return existing ? !!existing.visible : false;
  }
  var videos = asArray(list.videos);
  var visible = false;
  for (var i = 0; i < videos.length; i++) {
    if (isAnimeSafe(videos[i], true)) { visible = true; break; }
  }
  probe.entries[entry.id] = { name: entry.name, visible: visible, at: Date.now() };
  return visible;
}

function isDynamicCategoryId(categoryId) {
  var id = trim(categoryId);
  if (!id) return false;
  if (isRecord(readCatProbe().entries[id])) return true;
  var lists = [state.categories, readCacheJson(KV.CATS)];
  for (var i = 0; i < lists.length; i++) {
    if (!Array.isArray(lists[i])) continue;
    for (var j = 0; j < lists[i].length; j++) {
      var item = asRecord(lists[i][j]);
      if (trim(item.id) === id && CFG.DYNAMIC_CAT_RE.test(normalizeCategoryName(item.name))) {
        return true;
      }
    }
  }
  return false;
}

function loadCategories(force) {
  if (!force && state.categories) return state.categories;
  var probe = readCatProbe();
  if (!force) {
    var cached = readCacheJson(KV.CATS);
    if (Array.isArray(cached) && cached.length > 0) {
      // A legacy cache may list dynamic sections that were never
      // probed; refresh (and probe) instead of trusting it. Otherwise
      // re-clean on read so stale/duplicated headers do not linger,
      // keeping dynamic sections the probe last found populated.
      var unprobed = cached.some(function (item) {
        var entry = asRecord(item);
        return CFG.DYNAMIC_CAT_RE.test(normalizeCategoryName(entry.name)) &&
          !isRecord(probe.entries[trim(entry.id)]);
      });
      if (!unprobed) {
        var visible = cleanCategories(cached, dynamicKeepIds(probe));
        if (visible.length > 0) {
          state.categories = visible;
          return visible;
        }
      }
    }
  }
  var response = apiCall("/api/v1/app/client/type/listActive", { pageIndex: 1, pageSize: 100 });
  if (!response) return fallbackCategories();
  var types = asArray(response.types);
  var probedIds = {};
  for (var i = 0; i < types.length; i++) {
    var item = asRecord(types[i]);
    var id = trim(item.id);
    var name = normalizeCategoryName(item.name);
    if (!id || probedIds[id] || !CFG.DYNAMIC_CAT_RE.test(name)) continue;
    probedIds[id] = true;
    probeDynamicCategory({ id: id, name: name }, probe);
  }
  if (Object.keys(probedIds).length > 0) {
    writeCacheJson(KV.CAT_PROBE, probe, 7 * 24 * 3600 * 1000);
  }
  var result = cleanCategories(types, dynamicKeepIds(probe));
  if (result.length === 0) return fallbackCategories();
  state.categories = result;
  writeCacheJson(KV.CATS, result, CFG.CATEGORIES_CACHE_TTL_MS);
  return result;
}

function categories(force) {
  return loadCategories(!!force);
}

function validCategory(category) {
  var value = trim(category);
  if (!value) return true;
  var list = state.categories;
  if (!list) {
    var cached = readCacheJson(KV.CATS);
    if (Array.isArray(cached)) list = cached;
  }
  if (list) {
    for (var i = 0; i < list.length; i++) if (list[i].id === value) return true;
    // The cached list may predate a newly added category; refresh once
    // before rejecting an otherwise well-formed category id.
    if (/^\d{15,20}$/.test(value)) {
      var fresh = loadCategories(true);
      for (var j = 0; j < fresh.length; j++) if (fresh[j].id === value) return true;
      var fallbackOnly = fresh.every(function (item) {
        return Object.keys(CFG.DEFAULT_CAT_MAP).some(function (title) {
          return CFG.DEFAULT_CAT_MAP[title] === item.id;
        });
      });
      if (fallbackOnly) return true;
    }
    return false;
  }
  return /^\d{15,20}$/.test(value);
}

function dramaPageFrom(videos, pages, page, allowDynamic) {
  var items = mapCardList(videos, allowDynamic).map(dramaFromCard);
  var hasMore = isFinite(pages) && pages > 0 ? page < pages : videos.length >= CFG.PAGE_SIZE;
  return { items: items, hasMore: hasMore };
}

function fetchCatalogPage(page, category) {
  var p = positiveInt(page, 1);
  var cat = trim(category);
  var videos = [];
  var pages = NaN;
  if (!cat) {
    var data = apiCall("/api/v1/app/client/home/recommend", {
      categoryId: CFG.DEFAULT_CATEGORY_ID,
      tags: [],
      pageIndex: p,
      pageSize: CFG.PAGE_SIZE
    });
    if (!data) throw new Error("加载推荐失败");
    var guess = asRecord(data.guessYouLike);
    videos = asArray(guess.videos);
    if (!videos.length) videos = asArray(data.videos);
    pages = Number(asRecord(guess.pageinfo).pages);
    if (!(pages > 0)) pages = Number(asRecord(data.pageinfo).pages);
    if (!videos.length && p === 1) {
      var modules = apiCall("/api/v1/app/client/video/modules", {
        categoryId: "0",
        pageIndex: 1,
        pageSize: 12
      });
      var list = modules ? asArray(modules.list) : [];
      for (var mi = 0; mi < list.length; mi++) {
        videos = videos.concat(asArray(asRecord(list[mi]).items));
      }
    }
  } else {
    var list = apiCall("/api/v1/app/client/video/categoryList", {
      pageIndex: p,
      pageSize: CFG.PAGE_SIZE,
      categoryId: cat,
      filters: [],
      sort: "",
      billing: ""
    });
    if (!list) throw new Error("加载目录失败");
    videos = asArray(list.videos);
    pages = Number(asRecord(list.pageinfo).pages);
  }
  return dramaPageFrom(videos, pages, p, !!cat && isDynamicCategoryId(cat));
}

// Category pages are cached briefly; the home recommend feed (no
// category) is dynamic, so it is always fetched live and only falls
// back to the stale copy when the API is unreachable.
function catalogPage(page, category) {
  var p = positiveInt(page, 1);
  var cat = trim(category);
  var key = "jcy.v1.cat." + (cat ? encodeURIComponent(cat) : "home") + "." + p;
  var entry = readTimedCache(key);
  if (cat && timedCacheFresh(entry, CFG.CATALOG_CACHE_TTL_MS)) return entry.d;
  try {
    var result = fetchCatalogPage(p, cat);
    writeTimedCache(key, result);
    return result;
  } catch (e) {
    if (entry) {
      host.log("jcy 目录接口失败，使用缓存兜底: " + e.message);
      return entry.d;
    }
    throw e;
  }
}

function search(page, query) {
  var keyword = trim(query);
  if (!keyword) return { items: [], hasMore: false };
  var p = positiveInt(page, 1);
  var data = apiCall("/api/v1/app/client/video/search", {
    keyword: keyword,
    pageIndex: p,
    pageSize: CFG.PAGE_SIZE
  });
  if (!data) throw new Error("搜索失败");
  var videos = asArray(data.videos);
  return dramaPageFrom(videos, Number(asRecord(data.pageinfo).pages), p);
}

/* ==================== 详情 ==================== */

function buildChapters(videoId, episodes, players) {
  var playerOrder = [];
  var playerNames = {};
  var rawPlayers = asArray(players);
  var i;
  for (i = 0; i < rawPlayers.length; i++) {
    var player = asRecord(rawPlayers[i]);
    var pcode = trim(player.playerCode);
    if (pcode) {
      playerNames[pcode] = trim(player.playerName || pcode);
      if (playerOrder.indexOf(pcode) < 0) playerOrder.push(pcode);
    }
  }
  var groups = {};
  var groupKeys = [];
  var rawEpisodes = asArray(episodes);
  for (i = 0; i < rawEpisodes.length; i++) {
    var ep = asRecord(rawEpisodes[i]);
    var code = trim(ep.code || "mp4");
    if (!groups[code]) {
      groups[code] = [];
      groupKeys.push(code);
    }
    groups[code].push(ep);
  }
  var chosen = null;
  for (i = 0; i < playerOrder.length; i++) {
    if (groups[playerOrder[i]] && groups[playerOrder[i]].length) {
      chosen = playerOrder[i];
      break;
    }
  }
  if (chosen === null && groupKeys.length) chosen = groupKeys[0];
  if (chosen === null) return { code: "mp4", chapters: [] };
  host.log("jcy 线路: " + groupKeys.join(",") + " 主线路: " + chosen);
  var codeList = [chosen].concat(groupKeys);
  var episodesByCode = {};
  var episodeInfo = {};
  var episodeNumbers = [];
  for (var ci = 0; ci < groupKeys.length; ci++) {
    var groupCode = groupKeys[ci];
    var numbers = {};
    var groupItems = groups[groupCode];
    for (var gi = 0; gi < groupItems.length; gi++) {
      var groupNum = Number(groupItems[gi].episodeNum) || gi + 1;
      numbers[groupNum] = true;
      if (!episodeInfo[groupNum]) {
        episodeInfo[groupNum] = groupItems[gi];
        episodeNumbers.push(groupNum);
      } else if (groupCode === chosen) {
        episodeInfo[groupNum] = groupItems[gi];
      }
    }
    episodesByCode[groupCode] = numbers;
  }
  episodeNumbers.sort(function (a, b) { return a - b; });
  var chapters = [];
  var chapterCache = {};
  for (var j = 0; j < episodeNumbers.length; j++) {
    var episodeNum = episodeNumbers[j];
    var item = episodeInfo[episodeNum];
    var episodeName = trim(item.episodeName);
    var displayName = trim(item.displayName);
    var title = displayName || (episodeName ? "第" + episodeName + "集" : "第" + episodeNum + "集");
    var cid = host.chapterId(videoId, chosen + ":" + episodeNum);
    var lineCandidates = [];
    for (var li = 0; li < codeList.length; li++) {
      var lineCode = codeList[li];
      if (episodesByCode[lineCode] && episodesByCode[lineCode][episodeNum]) {
        var duplicate = false;
        for (var di = 0; di < lineCandidates.length; di++) {
          if (lineCandidates[di].c === lineCode) duplicate = true;
        }
        if (!duplicate) lineCandidates.push({ c: lineCode, e: episodeNum });
      }
    }
    if (!lineCandidates.length) lineCandidates.push({ c: chosen, e: episodeNum });
    chapters.push({
      id: cid,
      source: host.source,
      title: title,
      currentEpisode: episodeNum
    });
    chapterCache[cid] = { v: videoId, c: chosen, e: episodeNum, lines: lineCandidates };
  }
  // One cache entry per video instead of one write per episode.
  writeCacheJson("jcy.cpv." + videoId, chapterCache, 7 * 24 * 3600 * 1000);
  return { code: chosen, chapters: chapters };
}

function fetchDetail(sourceId) {
  var videoId = trim(sourceId);
  if (!videoId) throw new Error("作品 ID 不能为空");
  var detailResp = apiCall("/api/v1/app/client/video/detail", { videoId: videoId });
  if (!detailResp) throw new Error("加载作品详情失败");
  var video = asRecord(detailResp.video);
  if (!isRecord(detailResp.video) || Object.keys(video).length === 0) {
    throw new Error("未找到该作品");
  }
  if (!isAnimeSafe(video, true)) throw new Error("未找到该作品");
  var episodeResp = null;
  try {
    episodeResp = apiCall("/api/v1/app/client/resolve/episodes", { videoId: videoId });
  } catch (e) {
    host.log("jcy 加载剧集失败: " + e.message);
  }
  var title = trim(video.title) || videoId;
  var cover = fixCoverUrl(video.coverUrl, video.posterUrl);
  var descParts = [];
  var description = trim(video.description);
  if (description) descParts.push(description);
  var actors = trim(video.actors);
  var director = trim(video.director);
  if (actors && description.indexOf(actors) < 0) descParts.push("声优：" + actors);
  if (director && description.indexOf(director) < 0) descParts.push("导演：" + director);
  var built = buildChapters(videoId, episodeResp ? episodeResp.episodes : [], video.player);
  var totalEpisode = Number(video.totalEpisodes || 0);
  if (!(totalEpisode > 0)) totalEpisode = built.chapters.length;
  var tags = uniqueStrings(
    [trim(video.categoryName), Number(video.year) > 0 ? String(video.year) : "", trim(video.area)]
      .concat(splitCsv(video.tags || video.types))
      .filter(function (v) { return !!v; })
      .map(normalizeCategoryName)
  );
  var drama = {
    id: host.dramaId(videoId),
    source: host.source,
    sourceId: videoId,
    title: title,
    name: title,
    desc: descParts.join("\n"),
    intro: descParts.join("\n"),
    cover: cover,
    coverUrl: cover,
    pic: cover,
    totalEpisode: totalEpisode,
    category: normalizeCategoryName(video.categoryName || "动漫"),
    categoryName: normalizeCategoryName(video.categoryName || "动漫"),
    remark: formatRemarks(video),
    badge: formatRemarks(video),
    tags: uniqueStrings(tags),
    releaseStatus: video.isFinished === 1 ? "完结" : "连载"
  };
  var score = Number(video.score);
  if (isFinite(score) && score > 0) drama.score = String(score);
  if (Number(video.year) > 0) drama.year = String(video.year);
  return { drama: drama, chapters: built.chapters };
}

function detail(sourceId) {
  var videoId = trim(sourceId);
  if (!videoId) throw new Error("作品 ID 不能为空");
  var key = "jcy.v1.detail." + encodeURIComponent(videoId);
  var entry = readTimedCache(key);
  if (timedCacheFresh(entry, CFG.DETAIL_CACHE_TTL_MS)) return entry.d;
  try {
    var result = fetchDetail(videoId);
    writeTimedCache(key, result);
    return result;
  } catch (e) {
    // Only connectivity/API failures fall back to stale data; a work
    // that is gone or filtered out must stay gone.
    if (entry && e.message === "加载作品详情失败") {
      host.log("jcy 详情接口失败，使用缓存兜底: " + e.message);
      return entry.d;
    }
    throw e;
  }
}

/* ==================== 播放地址解析 ==================== */

function qualityRank(quality) {
  var value = trim(quality).toLowerCase();
  if (value.indexOf("4k") >= 0 || value.indexOf("2160") >= 0) return 500;
  if (value.indexOf("1080") >= 0) return 400;
  if (value.indexOf("720") >= 0) return 300;
  if (value.indexOf("480") >= 0) return 200;
  if (value.indexOf("360") >= 0) return 100;
  return 150;
}

function qualityDisplayName(item) {
  var quality = trim(item.quality).toUpperCase();
  var label = trim(item.label);
  if (quality === "4K") return "4K";
  if (label && quality && label.toUpperCase().indexOf(quality) < 0) return label + " " + quality;
  return label || quality || "默认";
}

function detectKind(url) {
  var value = String(url).toLowerCase();
  if (/\.m3u8(\?|$|#)/.test(value) || value.indexOf("m3u8") >= 0) return "hls";
  if (/\.mp4(\?|$|#)/.test(value)) return "mp4";
  if (/\.mpd(\?|$|#)/.test(value)) return "dash";
  if (/\.flv(\?|$|#)/.test(value)) return "flv";
  return "other";
}

function buildPlaylist(playlist) {
  var pl = asRecord(playlist);
  var segments = asArray(pl.segments);
  if (!segments.length) return null;
  function cleanUrl(value) {
    var url = trim(value);
    if (!url || /[\s\u0000-\u001f"']/.test(url)) return "";
    return /^https?:\/\/[^\/@\s]+/i.test(url) ? url : "";
  }
  var validSegments = [];
  var maxDuration = 1;
  var i;
  for (i = 0; i < segments.length; i++) {
    var segment = asRecord(segments[i]);
    var url = cleanUrl(segment.url);
    if (!url) continue;
    var duration = Number(segment.duration || 0);
    if (!isFinite(duration) || duration < 0) duration = 0;
    if (duration > maxDuration) maxDuration = Math.ceil(duration);
    validSegments.push({ url: url, duration: duration });
  }
  if (!validSegments.length) return null;
  var lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    "#EXT-X-TARGETDURATION:" + maxDuration,
    "#EXT-X-MEDIA-SEQUENCE:0"
  ];
  var key = asRecord(pl.key);
  var keyUri = cleanUrl(key.uri);
  if (keyUri) {
    var method = trim(key.method).toUpperCase();
    if (!/^[A-Z0-9-]+$/.test(method)) method = "AES-128";
    var keyLine = "#EXT-X-KEY:METHOD=" + method + ',URI="' + keyUri + '"';
    var iv = trim(key.iv);
    if (/^(0x)?[0-9a-fA-F]+$/.test(iv)) keyLine += ",IV=" + iv;
    lines.push(keyLine);
  }
  for (i = 0; i < validSegments.length; i++) {
    lines.push("#EXTINF:" + validSegments[i].duration.toFixed(3) + ",");
    lines.push(validSegments[i].url);
  }
  lines.push("#EXT-X-ENDLIST");
  return { url: validSegments[0].url, playlist: lines.join("\n") };
}

function exchangeQuality(videoId, code, episodeNum, quality, exchangeToken) {
  var response = apiCallRaw("/api/v1/app/client/resolve/exchange", {
    videoId: videoId,
    code: code,
    episodeNum: episodeNum,
    quality: trim(quality || ""),
    exchangeToken: exchangeToken
  });
  if (!response) return { ok: false, code: 0, msg: "" };
  var ex = isRecord(response.data) ? response.data : null;
  if ((response.code === 200 || response.success === true) && ex) {
    var playUrl = trim(ex.playUrl || "");
    if (playUrl && /^https?:\/\//i.test(playUrl)) {
      return { ok: true, url: playUrl, kind: detectKind(playUrl), code: 200, msg: "" };
    }
    if (isRecord(ex.playlist) && asArray(ex.playlist.segments).length > 0) {
      var built = buildPlaylist(ex.playlist);
      if (built && built.url) {
        return { ok: true, url: built.url, playlist: built.playlist, kind: "hls", code: 200, msg: "" };
      }
    }
  }
  return {
    ok: false,
    code: Number(response.code || 0),
    msg: trim((ex && ex.message) || response.msg || "")
  };
}

function parseTask(task) {
  var t = isRecord(task) ? task : {};
  var chapter = asRecord(t.chapter);
  var cid = trim(chapter.id || "");
  var cached = null;
  var cidParts = cid.split(":");
  if (cidParts.length >= 2 && cidParts[1]) {
    var perVideo = readCacheJson("jcy.cpv." + cidParts[1]);
    if (isRecord(perVideo) && isRecord(perVideo[cid])) cached = perVideo[cid];
  }
  if (!cached && cid) cached = readCacheJson("jcy.cp." + cid);
  if (cached && cached.v) {
    var ep = Number(cached.e) || 1;
    var cachedLines = [];
    if (Array.isArray(cached.lines)) {
      for (var cl = 0; cl < cached.lines.length; cl++) {
        var line = asRecord(cached.lines[cl]);
        var lineCode = trim(line.c);
        if (lineCode) cachedLines.push({ c: lineCode, e: Number(line.e) || ep });
      }
    }
    if (!cachedLines.length) cachedLines.push({ c: text(cached.c) || "mp4", e: ep });
    return {
      videoId: text(cached.v),
      code: text(cached.c) || "mp4",
      episodeNum: ep,
      lines: cachedLines
    };
  }
  var parts = cid.split(":");
  var videoId = "";
  var code = "mp4";
  var episodeNum = Number(chapter.currentEpisode) || 1;
  if (parts.length >= 4) {
    videoId = parts[1];
    code = parts[2] || "mp4";
    episodeNum = Number(parts[3]) || episodeNum;
  } else if (parts.length === 3) {
    videoId = parts[1];
    code = parts[2] || "mp4";
  }
  if (!videoId && t.dramaId) {
    var dparts = String(t.dramaId).split(":");
    if (dparts.length >= 2) videoId = dparts[1];
  }
  if (!videoId) throw new Error("缺少播放参数");
  return { videoId: videoId, code: code, episodeNum: episodeNum, lines: [{ c: code, e: episodeNum }] };
}

function resolveLine(videoId, code, episodeNum) {
  var qualityEnvelope = apiCallRaw("/api/v1/app/client/resolve/qualities", {
    videoId: videoId,
    code: code,
    episodeNum: episodeNum
  });
  var qualityResp =
    qualityEnvelope && (qualityEnvelope.code === 200 || qualityEnvelope.success === true)
      ? qualityEnvelope.data || {}
      : null;
  if (!qualityResp) return { ok: false, msg: (qualityEnvelope && (qualityEnvelope.msg || qualityEnvelope.message)) || "获取清晰度列表失败" };
  var exchangeToken = trim(qualityResp.exchangeToken);
  var qualities = asArray(qualityResp.qualities).map(asRecord);
  if (!qualities.length) qualities.push({ quality: "1080p", label: "超清", isVipOnly: false });
  qualities.sort(function (a, b) {
    return qualityRank(b.quality) - qualityRank(a.quality);
  });
  var free = qualities.filter(function (q) { return !q.isVipOnly; });
  var candidates = free.length ? free : qualities;
  var resolutions = [];
  var lastMessage = "";
  var tokenRefreshed = false;
  for (var i = 0; i < candidates.length && resolutions.length < 1; i++) {
    var q = candidates[i];
    var ex = exchangeQuality(videoId, code, episodeNum, trim(q.quality), exchangeToken);
    if (!ex.ok && ex.code !== 4032 && !tokenRefreshed) {
      tokenRefreshed = true;
      var refreshed = apiCall("/api/v1/app/client/resolve/qualities", {
        videoId: videoId,
        code: code,
        episodeNum: episodeNum
      });
      if (refreshed && refreshed.exchangeToken) {
        exchangeToken = trim(refreshed.exchangeToken);
        ex = exchangeQuality(videoId, code, episodeNum, trim(q.quality), exchangeToken);
      }
    }
    if (ex.ok) {
      resolutions.push({ name: qualityDisplayName(q), url: ex.url, kind: ex.kind, playlist: ex.playlist });
    } else if (ex.msg) {
      lastMessage = ex.msg;
    }
  }
  if (!resolutions.length) {
    return { ok: false, msg: lastMessage || "获取播放地址失败" };
  }
  var best = resolutions[0];
  var media = { url: best.url, credentials: { userAgent: CFG.UA_API } };
  if (best.playlist) media.playlist = best.playlist;
  return { ok: true, media: media };
}

function resolveMedia(task) {
  var info = parseTask(task);
  var candidates = [{ c: info.code, e: info.episodeNum }].concat(info.lines || []);
  var tried = {};
  var lastMessage = "";
  for (var i = 0; i < candidates.length; i++) {
    var line = candidates[i];
    var key = line.c + ":" + line.e;
    if (tried[key]) continue;
    tried[key] = true;
    var result = resolveLine(info.videoId, line.c, line.e);
    if (result.ok) {
      if (i > 0) host.log("jcy 自动换线成功: " + line.c);
      return result.media;
    }
    if (result.msg) lastMessage = result.msg;
    host.log("jcy 线路失败 " + line.c + ": " + (result.msg || ""));
  }
  var altTitle = trim(isRecord(task) ? task.dramaTitle : "");
  if (altTitle) {
    var alternates = findAlternateTitles(altTitle, info.videoId);
    for (var ai = 0; ai < alternates.length; ai++) {
      var alt = alternates[ai];
      var altEpisodes = apiCall("/api/v1/app/client/resolve/episodes", { videoId: alt.id });
      var episodes = asArray(altEpisodes && altEpisodes.episodes);
      for (var ei = 0; ei < episodes.length; ei++) {
        var ep = asRecord(episodes[ei]);
        if ((Number(ep.episodeNum) || ei + 1) !== info.episodeNum) continue;
        var epCode = trim(ep.code || "mp4");
        var altKey = alt.id + ":" + epCode + ":" + info.episodeNum;
        if (tried[altKey]) break;
        tried[altKey] = true;
        var altResult = resolveLine(alt.id, epCode, info.episodeNum);
        if (altResult.ok) {
          host.log("jcy 自动换源成功: " + alt.title + " (" + alt.id + "/" + epCode + ")");
          return altResult.media;
        }
        if (altResult.msg) lastMessage = altResult.msg;
        break;
      }
    }
  }
  throw new Error(lastMessage ? "获取播放地址失败：" + lastMessage : "获取播放地址失败");
}

function normalizeTitle(value) {
  return trim(value).toLowerCase().replace(/\s+/g, "").replace(/[·・:：\-—_]/g, "");
}

function findAlternateTitles(title, currentId) {
  var key = normalizeTitle(title);
  if (!key) return [];
  var data = apiCall("/api/v1/app/client/video/search", {
    keyword: title,
    pageIndex: 1,
    pageSize: CFG.PAGE_SIZE
  });
  if (!data) return [];
  var out = [];
  var videos = asArray(data.videos);
  for (var i = 0; i < videos.length && out.length < 4; i++) {
    var item = asRecord(videos[i]);
    var id = trim(item.id !== undefined && item.id !== null && item.id !== "" ? item.id : item.videoId);
    var name = trim(item.title || item.videoName || "");
    if (!id || id === currentId || !isAnimeSafe(item)) continue;
    var candidate = normalizeTitle(name);
    if (candidate !== key && candidate.indexOf(key) < 0 && key.indexOf(candidate) < 0) continue;
    out.push({ id: id, title: name });
  }
  return out;
}

module.exports = {
  categories: categories,
  validCategory: validCategory,
  catalogPage: catalogPage,
  search: search,
  detail: detail,
  resolveMedia: resolveMedia,
  coverAddress: function (drama, sourceId) {
    var value = isRecord(drama) ? drama.cover || drama.coverUrl || "" : drama;
    return fixCoverUrl(value);
  }
};
