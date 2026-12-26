// Mock-host tests for main.js. Run: node tests/main.test.js
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

function load(fetchImpl, cache = {}) {
  const calls = [];
  const host = {
    source: 'jcy', log: () => {},
    utf8Encode: s => new TextEncoder().encode(s),
    utf8Decode: b => new TextDecoder().decode(b),
    hexEncode: b => Buffer.from(b).toString('hex'),
    hexDecode: h => new Uint8Array(Buffer.from(h, 'hex')),
    preserveIntegers: s => s,
    sha256: b => new Uint8Array(crypto.createHash('sha256').update(b).digest()),
    sha512: b => new Uint8Array(crypto.createHash('sha512').update(b).digest()),
    md5: b => new Uint8Array(crypto.createHash('md5').update(b).digest()),
    randomBytes: n => new Uint8Array(crypto.randomBytes(n)),
    cacheGet: k => (k in cache ? cache[k] : null),
    cacheSet: (k, v) => { cache[k] = v; },
    loadState: () => 'android-0123456789abcdef', saveState: () => {},
    aesCbcDecrypt: () => { throw new Error('no aes'); },
    base64Decode: s => new Uint8Array(Buffer.from(s, 'base64')),
    dramaId: id => 'jcy:' + id, chapterId: (v, c) => 'jcy:' + v + ':' + c,
    setDynamicHosts: () => {},
    fetch: req => { calls.push(req.url); return fetchImpl(req); }
  };
  const sandbox = { host, module: { exports: {} }, console, Date, Math, JSON };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8'), sandbox);
  return { api: sandbox.module.exports, calls, cache };
}
const jsonResp = obj => ({ headers: {}, body: new TextEncoder().encode(JSON.stringify(obj)) });
let passed = 0;
function check(name, fn) { fn(); passed++; console.log('ok -', name); }

// API error JSON on first host fails over to the next host
check('error-code failover', () => {
  let n = 0;
  const { api } = load(() => (++n === 1
    ? jsonResp({ code: 500, data: { message: 'boom' } })
    : jsonResp({ code: 200, data: { videos: [{ id: '1', title: 'A' }], pageinfo: { pages: 1 } } })));
  assert.strictEqual(api.catalogPage(1, '123456789012345').items.length, 1);
});

// Dead cached hosts fall back to default hosts
check('default host fallback', () => {
  const cache = { 'jcy.v1.hosts': JSON.stringify(['https://dead.example']) };
  const { api, calls } = load(() => { throw new Error('down'); }, cache);
  assert.throws(() => api.catalogPage(1, '123456789012345'));
  assert.ok(calls.some(u => u.includes('qbfbf.zshtys888.com')));
});

// Private/loopback endpoints from address resolution are rejected
check('private endpoint rejected', () => {
  const cache = { 'jcy.v1.hosts': JSON.stringify(['http://192.168.1.1:8080', 'http://127.0.0.1']) };
  const { api, calls } = load(() => { throw new Error('down'); }, cache);
  assert.throws(() => api.catalogPage(1, '123456789012345'));
  assert.ok(!calls.some(u => u.includes('192.168') || u.includes('127.0.0.1')));
});

// One successful quality exchange is enough
check('single quality exchange', () => {
  const { api, calls } = load(req => {
    if (req.url.includes('/resolve/qualities')) return jsonResp({ code: 200, data: { exchangeToken: 'tok', qualities: [{ quality: '1080p' }, { quality: '720p' }] } });
    if (req.url.includes('/resolve/exchange')) return jsonResp({ code: 200, data: { playUrl: 'https://cdn.example/v.m3u8' } });
    throw new Error('unexpected ' + req.url);
  });
  api.resolveMedia({ chapter: { id: 'jcy:vid1:mp4:1', currentEpisode: 1 } });
  assert.strictEqual(calls.filter(u => u.includes('exchange')).length, 1);
});

// Expired exchange token is refreshed even before any success
check('token refresh on first failure', () => {
  let qualities = 0; let exchanges = 0;
  const { api } = load(req => {
    if (req.url.includes('/resolve/qualities')) return jsonResp({ code: 200, data: { exchangeToken: 'tok' + (++qualities), qualities: [{ quality: '1080p' }] } });
    if (req.url.includes('/resolve/exchange')) return ++exchanges === 1
      ? jsonResp({ code: 4001, data: { message: 'token expired' } })
      : jsonResp({ code: 200, data: { playUrl: 'https://cdn.example/v.m3u8' } });
    throw new Error('unexpected ' + req.url);
  });
  assert.strictEqual(api.resolveMedia({ chapter: { id: 'jcy:vid1:mp4:1' } }).url, 'https://cdn.example/v.m3u8');
  assert.strictEqual(qualities, 2);
});

// Playlist skips segments without URLs and strips injected lines
check('playlist sanitization', () => {
  const { api } = load(req => {
    if (req.url.includes('/resolve/qualities')) return jsonResp({ code: 200, data: { exchangeToken: 'tok', qualities: [{ quality: '1080p' }] } });
    if (req.url.includes('/resolve/exchange')) return jsonResp({ code: 200, data: { playlist: {
      key: { method: 'AES-128\n#EXT-X-ENDLIST', uri: 'https://cdn.example/k.bin', iv: '0x1234' },
      segments: [{ duration: 5 }, { url: 'https://cdn.example/seg1.ts', duration: 5 },
                 { url: 'https://cdn.example/seg2.ts\n#EXT-X-ENDLIST', duration: 5 }]
    } } });
    throw new Error('unexpected ' + req.url);
  });
  const media = api.resolveMedia({ chapter: { id: 'jcy:vid1:mp4:1' } });
  assert.strictEqual(media.url, 'https://cdn.example/seg1.ts');
  assert.strictEqual(media.playlist.split('#EXT-X-ENDLIST').length, 2);
  assert.ok(!media.playlist.includes('seg2'));
});

// Adult/non-anime detail is rejected
check('detail adult filter', () => {
  const { api } = load(req => {
    if (req.url.includes('/video/detail')) return jsonResp({ code: 200, data: { video: { title: 'X', categoryName: '伦理', totalEpisodes: 1 } } });
    if (req.url.includes('/resolve/episodes')) return jsonResp({ code: 200, data: { episodes: [{ code: 'mp4', episodeNum: 1 }] } });
    throw new Error('unexpected ' + req.url);
  });
  assert.throws(() => api.detail('999'));
});

// Chapters: union across lines, duplicates removed, one cache entry
check('chapter union and cache', () => {
  const cache = {};
  const { api } = load(req => {
    if (req.url.includes('/video/detail')) return jsonResp({ code: 200, data: { video: { title: 'X', categoryName: '日漫', totalEpisodes: 3, player: [{ playerCode: 'a' }, { playerCode: 'b' }] } } });
    if (req.url.includes('/resolve/episodes')) return jsonResp({ code: 200, data: { episodes: [
      { code: 'a', episodeNum: 1 }, { code: 'a', episodeNum: 1 }, { code: 'a', episodeNum: 2 },
      { code: 'b', episodeNum: 2 }, { code: 'b', episodeNum: 3 }
    ] } });
    throw new Error('unexpected ' + req.url);
  }, cache);
  const detail = api.detail('999');
  assert.strictEqual(detail.chapters.map(c => c.currentEpisode).join(','), '1,2,3');
  assert.strictEqual(new Set(detail.chapters.map(c => c.id)).size, 3);
  assert.strictEqual(Object.keys(cache).join(','), 'jcy.cpv.999');
});

// Cover URLs are scheme-allowlisted
check('cover scheme allowlist', () => {
  const { api } = load(() => { throw new Error('no net'); });
  assert.strictEqual(api.coverAddress({ cover: 'javascript:alert(1)' }), '');
  assert.strictEqual(api.coverAddress({ cover: '//img.example/a.jpg' }), 'https://img.example/a.jpg');
});

// Stale category cache refreshes before rejecting a new category
check('category cache refresh', () => {
  const cache = { 'jcy.v1.cats': JSON.stringify([{ id: '111111111111111', name: '日漫' }]) };
  const { api } = load(req => {
    if (req.url.includes('/type/listActive')) return jsonResp({ code: 200, data: { types: [
      { id: '111111111111111', name: '日漫' }, { id: '222222222222222', name: '新分类' }
    ] } });
    throw new Error('unexpected ' + req.url);
  }, cache);
  assert.strictEqual(api.validCategory('222222222222222'), true);
});

console.log(passed + ' tests passed');
