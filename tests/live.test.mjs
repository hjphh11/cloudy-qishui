// 实网联调测试：会请求真实的汽水音乐接口。默认跳过。
//   QISHUI_LIVE=1 node --test tests/live.test.mjs
// Windows PowerShell: $env:QISHUI_LIVE = "1"; node --test tests/live.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

const live = process.env.QISHUI_LIVE === "1";

function installHost() {
  const state = new Map();
  const secretState = new Map();
  globalThis.host = {
    platform: "win32",
    arch: "x64",
    dir: "/plugin",
    dataDir: "/data",
    storage: {
      get: (key) => state.get(key),
      set: (key, value) => state.set(key, JSON.parse(JSON.stringify(value))),
      remove: (key) => state.delete(key),
    },
    secrets: {
      get: (key) => secretState.get(key),
      set: (key, value) => secretState.set(key, value),
      remove: (key) => secretState.delete(key),
    },
    setting: () => "",
    language: () => "zh-CN",
    t: (value) => value,
    signInPrompt: () => {},
    openURL: () => {},
    emit: () => {},
  };
}

async function loadLive() {
  installHost();
  return await import(`../index.js?live=${Date.now()}`);
}

test("live: car search, suggest and lyrics", { skip: !live }, async () => {
  const mod = await loadLive();
  const words = await mod.suggest({ query: "起风了" });
  assert.ok(Array.isArray(words));

  const result = await mod.search({ query: "起风了", kind: "tracks", limit: 20 });
  assert.ok(result.tracks.length > 0, "search returned tracks");
  const track = result.tracks[0];
  assert.match(track.id, /^\d+$/);
  assert.ok(track.name.length > 0);
  assert.ok(track.artists.length > 0);
  assert.ok(track.album.id.length > 0);
  assert.ok(track.duration > 0);

  const page2 = await mod.search({ query: "起风了", kind: "tracks", offset: 20, limit: 20 });
  assert.ok(page2.tracks.length > 0, "second search page");
  const firstIds = new Set(result.tracks.map((t) => t.id));
  assert.ok(page2.tracks.every((t) => !firstIds.has(t.id)), "pages do not overlap");

  const lyr = await mod.lyrics({ id: track.id });
  assert.ok(lyr.lines && lyr.lines.length > 0, "lyrics parsed");
  assert.ok(lyr.lines.some((line) => line.text.length > 0));
  assert.ok(lyr.lrc.includes("["));
});

test("live: stream returns a real unencrypted M4A URL", { skip: !live }, async () => {
  const mod = await loadLive();
  const result = await mod.search({ query: "起风了", kind: "tracks", limit: 10 });
  let picked = null;
  let stream = null;
  for (const track of result.tracks) {
    try {
      const candidate = await mod.stream({ id: track.id, quality: "high" });
      if (candidate && candidate.url) {
        picked = track;
        stream = candidate;
        break;
      }
    } catch (error) {
      // 试听受限/无地址时继续找下一首可播的。
    }
  }
  assert.ok(picked, "found a playable track");
  assert.ok(stream.url.startsWith("https://"));
  assert.equal(stream.type, "m4a");
  assert.ok(stream.bitRate > 0);

  const response = await fetch(stream.url, { headers: { Range: "bytes=0-4095" } });
  assert.ok(response.status === 200 || response.status === 206, "audio CDN answered " + response.status);
  const contentType = response.headers.get("content-type") || "";
  assert.match(contentType, /audio\/(mp4|m4a|x-m4a|aac)/);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const head = String.fromCharCode(...bytes.slice(4, 8));
  assert.equal(head, "ftyp", "plain MP4 container, not encrypted CENC");
});

test("live: artist, album, playlist, discover, feed and comments", { skip: !live }, async () => {
  const mod = await loadLive();

  const searchArtists = await mod.search({ query: "林俊杰", kind: "artists", limit: 5 });
  assert.ok(searchArtists.artists.length > 0);
  const artistPage = await mod.artist({ id: searchArtists.artists[0].id });
  assert.ok(artistPage.artist.name.length > 0);
  assert.ok(artistPage.tracks.length > 0, "artist tracks");
  assert.ok(artistPage.albums.length > 0, "artist albums");

  const searchPlaylists = await mod.search({ query: "华语", kind: "playlists", limit: 5 });
  assert.ok(searchPlaylists.playlists.length > 0);
  assert.ok(searchPlaylists.playlists[0].id.length > 0);

  const discover = await mod.cloudy.discover;
  const charts = await discover.charts();
  assert.ok(charts.length > 0, "charts");
  assert.match(charts[0].id, /^chart-\d+$/);
  const rec = await discover.recommended();
  assert.ok(rec.length > 0, "recommended playlists");
  const pl = await mod.playlist({ id: rec[0].id });
  assert.ok(pl.tracks.length > 0, "playlist tracks");
  assert.ok(pl.name.length > 0);

  const firstTrack = pl.tracks[0];
  if (firstTrack.album && firstTrack.album.id) {
    const albumPage = await mod.album({ id: firstTrack.album.id });
    assert.ok(albumPage.album.name.length > 0);
    assert.ok(albumPage.tracks.length > 0, "album tracks");
  }

  const fm = await mod.cloudy.radio.fm({ mode: "DEFAULT" });
  assert.ok(fm.length > 0, "fm tracks");
  assert.ok(fm[0].id.length > 0);

  const page = await mod.cloudy.threads.comments({ thread: fm[0].thread, offset: 0, limit: 5 });
  assert.ok(Array.isArray(page.comments));
  assert.equal(typeof page.total, "number");
});
