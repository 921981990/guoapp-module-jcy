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

// No adult-keyword blocklist: a normal anime whose title contains
// 成人/写真 opens fine; a dynamic section （综艺） detail opens too
check('adult-keyword title not filtered', () => {
  const ok = load(req => {
    if (req.url.includes('/video/detail')) return jsonResp({ code: 200, data: { video: { title: '成人写真集', categoryName: '日漫', totalEpisodes: 1 } } });
    if (req.url.includes('/resolve/episodes')) return jsonResp({ code: 200, data: { episodes: [{ code: 'mp4', episodeNum: 1 }] } });
    throw new Error('unexpected ' + req.url);
  });
  assert.strictEqual(ok.api.detail('999').drama.title, '成人写真集');
  const dynamic = load(req => {
    if (req.url.includes('/video/detail')) return jsonResp({ code: 200, data: { video: { title: 'X', categoryName: '综艺', totalEpisodes: 1 } } });
    if (req.url.includes('/resolve/episodes')) return jsonResp({ code: 200, data: { episodes: [{ code: 'mp4', episodeNum: 1 }] } });
    throw new Error('unexpected ' + req.url);
  });
  assert.strictEqual(dynamic.api.detail('998').drama.title, 'X');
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
  assert.ok('jcy.cpv.999' in cache);
  assert.strictEqual(Object.keys(cache).filter(k => k.startsWith('jcy.cpv.')).length, 1);
});

// Cover URLs are scheme-allowlisted
check('cover scheme allowlist', () => {
  const { api } = load(() => { throw new Error('no net'); });
  assert.strictEqual(api.coverAddress({ cover: 'javascript:alert(1)' }), '');
  assert.strictEqual(api.coverAddress({ cover: '//img.example/a.jpg' }), 'https://img.example/a.jpg');
});

// Douban cover mirrors img2/img3/img9 hotlink-block (HTTP 418) without
// a douban referer; img1 serves the same file unchecked, so covers are
// rewritten there. A malformed coverUrl falls back to posterUrl.
check('douban cover mirror + poster fallback', () => {
  const { api } = load(req => {
    if (req.url.includes('/video/categoryList')) return jsonResp({ code: 200, data: { videos: [
      { id: '1', title: 'A', categoryName: '韩国动漫',
        coverUrl: 'https://img3.doubanio.com/view/photo/s_ratio_poster/public/p1.webp' },
      { id: '2', title: 'B', categoryName: '韩国动漫',
        coverUrl: 'not a url', posterUrl: 'https://img9.doubanio.com/view/photo/s_ratio_poster/public/p2.webp' },
      { id: '3', title: 'C', categoryName: '韩国动漫',
        coverUrl: 'http://p0.qhimg.com/t01.jpg' }
    ], pageinfo: { pages: 1 } } });
    throw new Error('unexpected ' + req.url);
  });
  const page = api.catalogPage(1, '316918481483202560');
  assert.strictEqual(page.items[0].cover,
    'https://img1.doubanio.com/view/photo/s_ratio_poster/public/p1.webp');
  assert.strictEqual(page.items[1].cover,
    'https://img1.doubanio.com/view/photo/s_ratio_poster/public/p2.webp');
  assert.strictEqual(page.items[2].cover, 'https://p0.qhimg.com/t01.jpg');
  assert.strictEqual(
    api.coverAddress({ cover: 'https://img2.doubanio.com/view/photo/x.jpg' }),
    'https://img1.doubanio.com/view/photo/x.jpg');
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

// Last-good host is reused first after a restart; the failed host cools
// down and is not retried while the good one answers
check('preferred host and cooldown', () => {
  const cache = { 'jcy.v1.hosts': JSON.stringify(['https://dead.example', 'https://good.example']) };
  const ok = () => jsonResp({ code: 200, data: { videos: [{ id: '1', title: 'A' }], pageinfo: { pages: 1 } } });
  const first = load(req => {
    if (req.url.includes('dead.example')) throw new Error('down');
    return ok();
  }, cache);
  assert.strictEqual(first.api.catalogPage(1, '123456789012345').items.length, 1);
  const second = load(() => ok(), cache);
  assert.strictEqual(second.api.catalogPage(2, '123456789012345').items.length, 1);
  assert.ok(second.calls[0].includes('good.example'));
  assert.ok(!second.calls.some(u => u.includes('dead.example')));
});

// When every host is cooled down they are still tried
check('all cooled still tried', () => {
  const cache = {
    'jcy.v1.hosts': JSON.stringify(['https://a.example']),
    'jcy.v1.hostHealth': JSON.stringify({ good: '', cool: { 'https://a.example': Date.now() + 60000 } })
  };
  const { api, calls } = load(req => {
    if (!req.url.includes('a.example')) throw new Error('down');
    return jsonResp({ code: 200, data: { videos: [{ id: '1', title: 'A' }], pageinfo: { pages: 1 } } });
  }, cache);
  assert.strictEqual(api.catalogPage(1, '123456789012345').items.length, 1);
  assert.ok(calls.some(u => u.includes('a.example')));
  assert.ok(!calls[0].includes('a.example'));
});

// Learned hosts sit behind the defaults as a fallback tier
check('learned host fallback', () => {
  const cache = { 'jcy.v1.hostsLearned': JSON.stringify(['https://learned.example']) };
  const { api, calls } = load(req => {
    if (req.url.includes('learned.example')) {
      return jsonResp({ code: 200, data: { videos: [{ id: '1', title: 'A' }], pageinfo: { pages: 1 } } });
    }
    throw new Error('down');
  }, cache);
  assert.strictEqual(api.catalogPage(1, '123456789012345').items.length, 1);
  const learnedAt = calls.findIndex(u => u.includes('learned.example'));
  assert.ok(learnedAt > 0);
  assert.ok(calls.slice(0, learnedAt).some(u => u.includes('qbfbf.zshtys888.com')));
});

// Category catalog is served from the short cache on repeat
check('catalog cache hit', () => {
  let fetches = 0;
  const { api } = load(() => {
    fetches++;
    return jsonResp({ code: 200, data: { videos: [{ id: '1', title: 'A' }], pageinfo: { pages: 1 } } });
  });
  api.catalogPage(1, '123456789012345');
  api.catalogPage(1, '123456789012345');
  assert.strictEqual(fetches, 1);
});

// Home recommend is dynamic: fetched live every time
check('home recommend not fresh-cached', () => {
  let fetches = 0;
  const { api } = load(() => {
    fetches++;
    return jsonResp({ code: 200, data: { guessYouLike: { videos: [{ id: '1', title: 'A' }], pageinfo: { pages: 1 } } } });
  });
  api.catalogPage(1, '');
  api.catalogPage(1, '');
  assert.strictEqual(fetches, 2);
});

// Stale catalog cache covers an API outage
check('catalog stale fallback', () => {
  const stale = { items: [{ id: 'jcy:1', title: 'Old' }], hasMore: false };
  const cache = {
    'jcy.v1.cat.123456789012345.1': JSON.stringify({ t: Date.now() - 3600000, d: stale })
  };
  const { api } = load(() => { throw new Error('down'); }, cache);
  assert.strictEqual(api.catalogPage(1, '123456789012345').items[0].title, 'Old');
});

// Detail is served from the short cache on repeat
check('detail cache hit', () => {
  let detailFetches = 0;
  const { api } = load(req => {
    if (req.url.includes('/video/detail')) {
      detailFetches++;
      return jsonResp({ code: 200, data: { video: { title: 'X', categoryName: '日漫', totalEpisodes: 1 } } });
    }
    if (req.url.includes('/resolve/episodes')) return jsonResp({ code: 200, data: { episodes: [{ code: 'mp4', episodeNum: 1 }] } });
    throw new Error('unexpected ' + req.url);
  });
  api.detail('999');
  api.detail('999');
  assert.strictEqual(detailFetches, 1);
});

// Stale detail cache covers an API outage, but a missing work stays gone
check('detail stale fallback', () => {
  const stale = { drama: { title: 'Old' }, chapters: [] };
  const cache = {
    'jcy.v1.detail.999': JSON.stringify({ t: Date.now() - 3600000, d: stale })
  };
  const down = load(() => { throw new Error('down'); }, cache);
  assert.strictEqual(down.api.detail('999').drama.title, 'Old');
  const missing = load(req => {
    if (req.url.includes('/video/detail')) return jsonResp({ code: 200, data: { video: null } });
    throw new Error('unexpected ' + req.url);
  }, cache);
  assert.throws(() => missing.api.detail('999'));
});

// Dynamic sections （电影/电视剧/更多精彩） with no watchable items
// stay out of the header, 动漫电影 stays; a legacy cache listing
// unprobed 电影 is re-probed instead of trusted
check('dynamic categories hidden when empty', () => {
  let listCalls = 0;
  const { api } = load(req => {
    if (req.url.includes('/type/listActive')) return jsonResp({ code: 200, data: { types: [
      { id: '395169485606850560', name: '电影' },
      { id: '316918479042117632', name: '日漫' },
      { id: '395169991744425984', name: '电视剧' },
      { id: '316918480950525952', name: '动漫电影' },
      { id: '395168235306913792', name: '更多精彩' }
    ] } });
    if (req.url.includes('/video/categoryList')) {
      listCalls++;
      // First three calls are the 电影/电视剧/更多精彩 probes: empty.
      // The fourth is the 动漫电影 page.
      if (listCalls <= 3) return jsonResp({ code: 200, data: { videos: [], pageinfo: { pages: 0 } } });
      return jsonResp({ code: 200, data: { videos: [
        { id: '1', title: 'Live Action', categoryName: '电影' },
        { id: '2', title: 'Anime Film', categoryName: '动漫电影' }
      ], pageinfo: { pages: 1 } } });
    }
    throw new Error('unexpected ' + req.url);
  });
  assert.strictEqual(api.categories(true).map(c => c.name).join(','), '日漫,动漫电影');
  const page = api.catalogPage(1, '316918480950525952');
  assert.strictEqual(page.items.length, 1);
  assert.strictEqual(page.items[0].title, 'Anime Film');

  const cache = { 'jcy.v1.cats': JSON.stringify([
    { id: '395169485606850560', name: '电影' },
    { id: '316918479042117632', name: '日漫' }
  ]) };
  const cached = load(req => {
    if (req.url.includes('/type/listActive')) return jsonResp({ code: 200, data: { types: [
      { id: '395169485606850560', name: '电影' },
      { id: '316918479042117632', name: '日漫' }
    ] } });
    if (req.url.includes('/video/categoryList')) return jsonResp({ code: 200, data: { videos: [], pageinfo: { pages: 0 } } });
    throw new Error('unexpected ' + req.url);
  }, cache);
  assert.strictEqual(cached.api.categories(false).map(c => c.name).join(','), '日漫');
});

// Once 电影/电视剧 hold real items they appear in the header, and
// 更多精彩 holding only 电视剧 items appears too (电视剧 is itself
// dynamic); catalog items are visible (综艺 items included, adult
// keywords no longer blocked), detail opens, search stays strict on
// non-anime categories, probe verdict cached
check('dynamic category appears when populated', () => {
  const cache = {};
  let probeCalls = 0;
  let catalogCalls = 0;
  const { api, calls } = load(req => {
    if (req.url.includes('/type/listActive')) return jsonResp({ code: 200, data: { types: [
      { id: '316918479042117632', name: '日漫' },
      { id: '395169485606850560', name: '电影' },
      { id: '395169991744425984', name: '电视剧' },
      { id: '395168235306913792', name: '更多精彩' }
    ] } });
    if (req.url.includes('/video/categoryList')) {
      catalogCalls++;
      if (catalogCalls === 1) { // 电影 probe: populated
        probeCalls++;
        return jsonResp({ code: 200, data: { videos: [
          { id: '1', title: 'Real Film', categoryName: '电影' }
        ], pageinfo: { pages: 1, total: 1 } } });
      }
      if (catalogCalls === 2) { // 电视剧 probe: populated
        probeCalls++;
        return jsonResp({ code: 200, data: { videos: [
          { id: '9', title: 'TV Drama', categoryName: '电视剧' }
        ], pageinfo: { pages: 1, total: 1 } } });
      }
      if (catalogCalls === 3) { // 更多精彩 probe: only 电视剧 items
        probeCalls++;
        return jsonResp({ code: 200, data: { videos: [
          { id: '9', title: 'TV Drama', categoryName: '电视剧' }
        ], pageinfo: { pages: 1, total: 1 } } });
      }
      if (catalogCalls === 4) return jsonResp({ code: 200, data: { videos: [ // 电影 catalog page
        { id: '1', title: 'Real Film', categoryName: '电影' },
        { id: '2', title: '伦理片', categoryName: '电影' },
        { id: '3', title: 'TV Drama', categoryName: '电视剧' },
        { id: '5', title: 'Variety Show', categoryName: '综艺' }
      ], pageinfo: { pages: 1 } } });
      return jsonResp({ code: 200, data: { videos: [ // 电视剧 catalog page
        { id: '9', title: 'TV Drama', categoryName: '电视剧' },
        { id: '6', title: '伦理剧', categoryName: '电视剧' }
      ], pageinfo: { pages: 1 } } });
    }
    if (req.url.includes('/video/search')) return jsonResp({ code: 200, data: { videos: [
      { id: '1', title: 'Real Film', categoryName: '电影' },
      { id: '9', title: 'TV Drama', categoryName: '电视剧' },
      { id: '5', title: 'Variety Show', categoryName: '综艺' },
      { id: '4', title: 'Anime', categoryName: '日漫' },
      { id: '7', title: '成人写真', categoryName: '日漫' }
    ], pageinfo: { pages: 1 } } });
    throw new Error('unexpected ' + req.url);
  }, cache);
  assert.strictEqual(api.categories(true).map(c => c.name).join(','), '日漫,电影,电视剧,更多精彩');
  assert.strictEqual(probeCalls, 3);
  // Forced refresh reuses the cached probe verdicts, no re-probing
  assert.strictEqual(api.categories(true).map(c => c.name).join(','), '日漫,电影,电视剧,更多精彩');
  assert.strictEqual(probeCalls, 3);
  const page = api.catalogPage(1, '395169485606850560');
  assert.strictEqual(page.items.map(i => i.title).join(','), 'Real Film,伦理片,TV Drama,Variety Show');
  const tvPage = api.catalogPage(1, '395169991744425984');
  assert.strictEqual(tvPage.items.map(i => i.title).join(','), 'TV Drama,伦理剧');
  // Search keeps the strict non-anime filter, adult keywords pass
  assert.strictEqual(api.search(1, 'Film').items.map(i => i.title).join(','), 'Anime,成人写真');
  assert.ok(calls.length > 0);

  // Restart with the same cache: header from cache, no network
  const restarted = load(() => { throw new Error('no net'); }, cache);
  assert.strictEqual(restarted.api.categories(false).map(c => c.name).join(','), '日漫,电影,电视剧,更多精彩');

  // Detail opens for 电影/电视剧 items, adult-keyword titles included
  const detailOk = load(req => {
    if (req.url.includes('/video/detail')) return jsonResp({ code: 200, data: { video: { title: 'Real Film', categoryName: '电影', totalEpisodes: 1 } } });
    if (req.url.includes('/resolve/episodes')) return jsonResp({ code: 200, data: { episodes: [{ code: 'mp4', episodeNum: 1 }] } });
    throw new Error('unexpected ' + req.url);
  });
  assert.strictEqual(detailOk.api.detail('1').drama.title, 'Real Film');
  const tvDetailOk = load(req => {
    if (req.url.includes('/video/detail')) return jsonResp({ code: 200, data: { video: { title: 'TV Drama', categoryName: '电视剧', totalEpisodes: 1 } } });
    if (req.url.includes('/resolve/episodes')) return jsonResp({ code: 200, data: { episodes: [{ code: 'mp4', episodeNum: 1 }] } });
    throw new Error('unexpected ' + req.url);
  });
  assert.strictEqual(tvDetailOk.api.detail('9').drama.title, 'TV Drama');
  const tvDetailAdult = load(req => {
    if (req.url.includes('/video/detail')) return jsonResp({ code: 200, data: { video: { title: '伦理剧', categoryName: '电视剧', totalEpisodes: 1 } } });
    if (req.url.includes('/resolve/episodes')) return jsonResp({ code: 200, data: { episodes: [{ code: 'mp4', episodeNum: 1 }] } });
    throw new Error('unexpected ' + req.url);
  });
  assert.strictEqual(tvDetailAdult.api.detail('6').drama.title, '伦理剧');
  const detailAdult = load(req => {
    if (req.url.includes('/video/detail')) return jsonResp({ code: 200, data: { video: { title: '伦理片', categoryName: '电影', totalEpisodes: 1 } } });
    if (req.url.includes('/resolve/episodes')) return jsonResp({ code: 200, data: { episodes: [{ code: 'mp4', episodeNum: 1 }] } });
    throw new Error('unexpected ' + req.url);
  });
  assert.strictEqual(detailAdult.api.detail('2').drama.title, '伦理片');
});

// Former hide-list sections （综艺/纪录片/体育/直播/短剧/电影解说/午夜）
// are dynamic like 电影/电视剧: populated ones appear (substring names
// like 体育赛事 included), empty ones stay out, catalog/detail open,
// search stays strict; 午夜动漫 is a normal anime section, not dynamic
check('former hide-list categories are dynamic', () => {
  let listCalls = 0;
  const { api } = load(req => {
    if (req.url.includes('/type/listActive')) return jsonResp({ code: 200, data: { types: [
      { id: '316918479042117632', name: '日漫' },
      { id: '100000000000000001', name: '综艺' },
      { id: '100000000000000002', name: '纪录片' },
      { id: '100000000000000003', name: '体育赛事' },
      { id: '100000000000000004', name: '午夜动漫' },
      { id: '395168235306913792', name: '更多精彩' }
    ] } });
    if (req.url.includes('/video/categoryList')) {
      listCalls++;
      // Probes run in list order: 综艺 populated, 纪录片 empty,
      // 体育赛事 populated, 更多精彩 holds only 综艺 items.
      // The fifth call is the 综艺 catalog page.
      if (listCalls === 2) return jsonResp({ code: 200, data: { videos: [], pageinfo: { pages: 0 } } });
      if (listCalls === 4) return jsonResp({ code: 200, data: { videos: [
        { id: '5', title: 'Variety Show', categoryName: '综艺' }
      ], pageinfo: { pages: 1 } } });
      return jsonResp({ code: 200, data: { videos: [
        { id: '5', title: 'Variety Show', categoryName: '综艺' },
        { id: '6', title: 'Match', categoryName: '体育赛事' }
      ], pageinfo: { pages: 1 } } });
    }
    if (req.url.includes('/video/search')) return jsonResp({ code: 200, data: { videos: [
      { id: '5', title: 'Variety Show', categoryName: '综艺' },
      { id: '6', title: 'Match', categoryName: '体育赛事' },
      { id: '4', title: 'Anime', categoryName: '日漫' },
      { id: '7', title: 'Late Anime', categoryName: '午夜动漫' }
    ], pageinfo: { pages: 1 } } });
    throw new Error('unexpected ' + req.url);
  });
  // 纪录片 empty -> hidden; 综艺/体育赛事 populated -> shown;
  // 更多精彩 holding only 综艺 items -> shown; 午夜动漫 normal
  assert.strictEqual(api.categories(true).map(c => c.name).join(','),
    '日漫,综艺,体育赛事,午夜动漫,更多精彩');
  const page = api.catalogPage(1, '100000000000000001');
  assert.strictEqual(page.items.map(i => i.title).join(','), 'Variety Show,Match');
  assert.strictEqual(api.search(1, 'Show').items.map(i => i.title).join(','), 'Anime,Late Anime');
});

// Simp/trad twins of one category collapse to a single simplified
// header (different ids: the simplified entry wins; stale cache with
// both twins is cleaned on read; fallback names are simplified)
check('simp/trad category dedupe', () => {
  const { api } = load(req => {
    if (req.url.includes('/type/listActive')) return jsonResp({ code: 200, data: { types: [
      { id: '111111111111111', name: '國漫' },
      { id: '316918479834841088', name: '国漫' },
      { id: '316918481483202560', name: '韓國動漫' },
      { id: '316918480950525952', name: '动漫电影' },
      { id: '316918480950525952', name: '動漫電影' }
    ] } });
    if (req.url.includes('/video/categoryList')) return jsonResp({ code: 200, data: { videos: [
      { id: '1', title: 'A', categoryName: '韩国动漫', tags: '韓國動漫,爱情' }
    ], pageinfo: { pages: 1 } } });
    throw new Error('unexpected ' + req.url);
  });
  const cats = api.categories(true);
  assert.strictEqual(cats.map(c => c.name).join(','), '国漫,韩国动漫,动漫电影');
  assert.strictEqual(cats[0].id, '316918479834841088');
  const page = api.catalogPage(1, '316918481483202560');
  assert.strictEqual(page.items[0].tags.join(','), '韩国动漫,爱情');

  const cache = { 'jcy.v1.cats': JSON.stringify([
    { id: '316918479834841088', name: '國漫' },
    { id: '316918479834841088', name: '国漫' },
    { id: '316918481835524097', name: '歐美動漫' }
  ]) };
  const cached = load(() => { throw new Error('no net'); }, cache);
  assert.strictEqual(cached.api.categories(false).map(c => c.name).join(','), '国漫,欧美动漫');

  const offline = load(() => { throw new Error('down'); });
  assert.strictEqual(
    offline.api.categories(true).map(c => c.name).join(','),
    '日漫,国漫,韩国动漫,动漫电影,欧美动漫,动态漫,其他动漫'
  );
});


// Host derives extra header tabs from library items' category values
// (guoapp SourceCatalog local categories, deduped by exact name), so
// items must never carry a traditional category even if the API does.
check('item category normalized for host tabs', () => {
  const { api } = load(req => {
    if (req.url.includes('/video/categoryList')) return jsonResp({ code: 200, data: { videos: [
      { id: '1', title: 'A', categoryName: '國漫' },
      { id: '2', title: 'B', categoryName: '歐美動漫' }
    ], pageinfo: { pages: 1 } } });
    if (req.url.includes('/video/detail')) return jsonResp({ code: 200, data: { video: {
      title: 'A', categoryName: '動態漫', totalEpisodes: 1 } } });
    if (req.url.includes('/resolve/episodes')) return jsonResp({ code: 200, data: { episodes: [
      { code: 'mp4', episodeNum: 1 } ] } });
    throw new Error('unexpected ' + req.url);
  });
  const page = api.catalogPage(1, '316918479834841088');
  assert.strictEqual(page.items.map(i => i.category).join(','), '国漫,欧美动漫');
  assert.strictEqual(page.items.map(i => i.categoryName).join(','), '国漫,欧美动漫');
  const detail = api.detail('1');
  assert.strictEqual(detail.drama.category, '动态漫');
  assert.strictEqual(detail.drama.categoryName, '动态漫');
});

console.log(passed + ' tests passed');
