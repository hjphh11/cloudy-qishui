import test from "node:test";
import assert from "node:assert/strict";
import { loadPlugin, img, carTrack, carEnvelope, lunaTrack, trackV2, pageOf } from "./harness.js";

const isCar = (url) => url.hostname === "open.douyin.com";
const isApi = (url) => url.hostname === "api.qishui.com";

test("search tracks maps the car API result and sends the expected request", async () => {
  const { mod, calls } = await loadPlugin({
    handler: (url, init) => {
      if (isCar(url) && url.pathname.endsWith("/search/")) {
        if (JSON.parse(init.body).cursor === "20") return carEnvelope("tracks", [], { has_more: false });
        return carEnvelope("tracks", [
          carTrack(),
          carTrack({
            base: { id: "1002", name: "晴天", duration_ms: 269000 },
            related: {
              album_link: { id: "2001", name: "叶惠美", release_date: 1059667200 },
              artist_links: [{ id: "3002", name: "周杰伦", simple_display_name: "周杰伦", url_avatar: { uri: "aweme-avatar/jay", urls: ["https://p11.douyinpic.com/aweme/720x720/jay.jpeg?from=1"] } }],
            },
            display: { cover_url: img("cover-2") },
          }),
        ], { has_more: true, next_cursor: "20" });
      }
      throw new Error("unexpected " + url);
    },
  });

  const result = await mod.search({ query: "起风了", kind: "tracks", offset: 0, limit: 20 });
  assert.equal(result.tracks.length, 2);
  // 第二页为空，跟到底后 more 为 false。
  assert.equal(result.more, false);
  const [first, second] = result.tracks;
  assert.equal(first.id, "1001");
  assert.equal(first.name, "起风了");
  assert.equal(first.duration, 313339);
  assert.equal(first.thread, "track:1001");
  assert.equal(first.url, "https://www.qishui.com/share/track?track_id=1001");
  assert.equal(first.artists[0].id, "3001");
  assert.equal(first.artists[0].name, "买辣椒也用券");
  assert.equal(
    first.artists[0].imageUrl,
    "https://p3-luna.douyinpic.com/img/avatar-1~tplv-b829550vbb-crop-center:400:400.jpg",
  );
  assert.equal(first.album.id, "2001");
  assert.equal(first.album.name, "起风了");
  assert.equal(first.album.released, "2019-01-01");
  assert.equal(
    first.album.imageUrl,
    "https://p3-luna.douyinpic.com/img/cover-1~tplv-b829550vbb-crop-center:400:400.jpg",
  );
  // An avatar without template_prefix keeps the CDN's own URL.
  assert.equal(second.artists[0].imageUrl, "https://p11.douyinpic.com/aweme/720x720/jay.jpeg?from=1");

  const call = calls[0];
  assert.equal(call.method, "POST");
  assert.equal(call.url.searchParams.get("app_name"), "luna_music_car");
  assert.equal(call.url.searchParams.get("device_platform"), "android");
  assert.match(call.headers["User-Agent"], /com\.luna\.music\.car/);
  const body = JSON.parse(call.body);
  assert.equal(body.q, "起风了");
  assert.equal(body.search_type, "track");
  assert.equal(body.cursor, "0");
  assert.equal(body.search_scene, "main");
  assert.match(body.search_id, /^[0-9a-f-]{36}$/);
});

test("search tracks follows next_cursor to fill a larger limit", async () => {
  let page = 0;
  const { mod, calls } = await loadPlugin({
    handler: (url) => {
      page += 1;
      const items = [];
      for (let i = 0; i < 20; i += 1) {
        items.push(carTrack({ base: { id: String(page * 100 + i), name: "歌" + i, duration_ms: 1000 } }));
      }
      return carEnvelope("tracks", items, page === 1 ? { has_more: true, next_cursor: "20" } : { has_more: false });
    },
  });
  const result = await mod.search({ query: "歌", kind: "tracks", offset: 0, limit: 25 });
  assert.equal(result.tracks.length, 25);
  assert.equal(result.more, false);
  assert.equal(calls.length, 2);
  assert.equal(JSON.parse(calls[1].body).cursor, "20");
});

test("search artists, playlists and albums", async () => {
  let carMode = "";
  const { mod, calls } = await loadPlugin({
    handler: (url) => {
      if (!isCar(url)) throw new Error("unexpected " + url);
      const body = JSON.parse(calls[calls.length - 1].body);
      carMode = body.search_type;
      if (carMode === "artist") {
        return carEnvelope("artists", [{
          entity: {
            artist: {
              base_info: {
                id: "3001", name: "林俊杰", simple_display_name: "林俊杰", name_translation: "JJ Lin",
                intro: "新加坡流行歌手", alias: ["JJ"], count_tracks: 205, count_albums: 32, url_avatar: img("lin"),
              },
            },
          },
        }], { has_more: false });
      }
      if (carMode === "playlist") {
        return carEnvelope("playlists", [{
          entity: {
            playlist: {
              base_info: { id: "4001", title: "华语精选", desc: "好歌", owner_id: "x" },
              display_info: { url_cover: img("pl-cover") },
              resource_cnt: { track_cnt: 80 },
            },
          },
        }], { has_more: true, next_cursor: "20" });
      }
      if (carMode === "track") {
        return carEnvelope("tracks", [
          carTrack({ base: { id: "1", name: "A", duration_ms: 1 }, related: { album_link: { id: "al1", name: "专辑一" }, artist_links: [{ id: "ar1", name: "歌手" }] } }),
          carTrack({ base: { id: "2", name: "B", duration_ms: 1 }, related: { album_link: { id: "al1", name: "专辑一" }, artist_links: [{ id: "ar1", name: "歌手" }] } }),
          carTrack({ base: { id: "3", name: "C", duration_ms: 1 }, related: { album_link: { id: "al2", name: "专辑二" }, artist_links: [{ id: "ar2", name: "歌手二" }] } }),
        ]);
      }
      throw new Error("bad kind " + carMode);
    },
  });

  const artists = await mod.search({ query: "林俊杰", kind: "artists" });
  assert.equal(artists.artists.length, 1);
  assert.deepEqual(artists.artists[0], {
    id: "3001", name: "林俊杰",
    imageUrl: "https://p3-luna.douyinpic.com/img/lin~tplv-b829550vbb-crop-center:400:400.jpg",
    alias: ["JJ"], trans: "JJ Lin", brief: "新加坡流行歌手", trackCount: 205, albumCount: 32,
  });

  const lists = await mod.search({ query: "华语", kind: "playlists", limit: 10 });
  assert.equal(lists.more, true);
  assert.equal(lists.playlists[0].id, "4001");
  assert.equal(lists.playlists[0].name, "华语精选");
  assert.equal(lists.playlists[0].description, "好歌");
  assert.equal(lists.playlists[0].trackCount, 80);
  assert.match(lists.playlists[0].imageUrl, /pl-cover~tplv-b829550vbb-crop-center:400:400\.jpg$/);

  const albums = await mod.search({ query: "华语", kind: "albums", limit: 10 });
  assert.deepEqual(albums.albums.map((a) => [a.id, a.name]), [["al1", "专辑一"], ["al2", "专辑二"]]);
  assert.equal(albums.albums[0].artists[0].name, "歌手");

  // Kinds we don't support answer empty without any request.
  const before = calls.length;
  assert.deepEqual(await mod.search({ query: "x", kind: "users" }), { more: false });
  assert.equal(calls.length, before);
});

test("search surfaces a car API refusal", async () => {
  const { mod } = await loadPlugin({
    handler: () => ({ err_no: 4001, status_info: { status_msg: "搜索太频繁" } }),
  });
  await assert.rejects(() => mod.search({ query: "x", kind: "tracks" }), (error) => {
    assert.equal(error.code, "refused");
    assert.equal(error.message, "搜索太频繁");
    return true;
  });
});

test("suggest returns unique words from the car suggest API", async () => {
  const { mod, calls } = await loadPlugin({
    handler: (url) => {
      assert.ok(url.pathname.endsWith("/search/sug/"));
      return { data: { sugs: [{ suggestion: "晴天" }, { suggestion: "晴天" }, { suggestion: "周杰伦 晴天" }] } };
    },
  });
  assert.deepEqual(await mod.suggest({ query: "晴天" }), ["晴天", "周杰伦 晴天"]);
  assert.equal(JSON.parse(calls[0].body).sug_scene, "main");
  assert.deepEqual(await mod.suggest({ query: " " }), []);
});

test("stream picks the requested tier, falls back lower, and honors avoid hosts", async () => {
  const { mod, calls } = await loadPlugin({
    handler: (url) => {
      if (isApi(url) && url.pathname === "/luna/h5/track_v2") return trackV2(url.searchParams.get("track_id"));
      throw new Error("unexpected " + url);
    },
  });

  const high = await mod.stream({ id: "1001", quality: "high" });
  assert.equal(high.url, "https://v95-sz-luna.douyinvod.com/a/main-higher.m4a?a=1");
  assert.equal(high.type, "m4a");
  assert.equal(high.quality, "high");
  assert.equal(high.bitRate, 129466);
  assert.equal(high.size, 2798443);

  // The same track was requested once; lower tiers come from the detail cache.
  const standard = await mod.stream({ id: "1001", quality: "standard" });
  assert.equal(standard.quality, "standard");
  assert.equal(standard.url, "https://v95-sz-luna.douyinvod.com/a/main-medium.m4a?a=1");
  assert.equal(calls.length, 1);

  const highest = await mod.stream({ id: "1001", quality: "highest" });
  assert.equal(highest.quality, "highest");
  assert.equal(highest.bitRate, 257519);

  // Avoid the main host: the backup URL on the same tier is used.
  const backup = await mod.stream({ id: "1001", quality: "high", avoid: ["V95-SZ-LUNA.DOUYINVOD.COM"] });
  assert.equal(backup.url, "https://v11-luna.douyinvod.com/a/back-higher.m4a");

  // Avoid both hosts: fall through to the next usable tier below.
  await assert.rejects(
    () => mod.stream({ id: "1001", quality: "highest", avoid: ["v95-sz-luna.douyinvod.com", "v11-luna.douyinvod.com"] }),
    (error) => error.code === "noStream",
  );
});

test("stream falls back to a lower tier when the requested one is missing", async () => {
  const { mod } = await loadPlugin({
    handler: (url) => trackV2("1001", {
      streams: [
        { quality: "medium", bitrate: 65471, size: 100, url: "https://cdn.example/m.m4a", backup: "" },
        { quality: "higher", bitrate: 129466, size: 200, url: "https://cdn.example/h.m4a", backup: "" },
      ],
    }),
  });
  const out = await mod.stream({ id: "1001", quality: "highest" });
  assert.equal(out.quality, "high");
  assert.equal(out.url, "https://cdn.example/h.m4a");
});

test("stream reports an unavailable track and rejects bad ids", async () => {
  const { mod } = await loadPlugin({
    handler: () => ({ status_code: 1000004, status_info: { status_msg: "参数错误" } }),
  });
  await assert.rejects(() => mod.stream({ id: "1001", quality: "high" }), (error) => {
    assert.equal(error.code, "unavailable");
    return true;
  });
  await assert.rejects(() => mod.stream({ id: "../etc", quality: "high" }), (error) => error.code === "unavailable");
});

test("lyrics parses KRC word timing and attaches the Chinese translation", async () => {
  const { mod } = await loadPlugin({
    handler: (url) => trackV2(url.searchParams.get("track_id")),
  });
  const out = await mod.lyrics({ id: "1001" });
  assert.equal(out.lines.length, 2);
  assert.equal(out.lines[0].start, 1000);
  assert.equal(out.lines[0].end, 4000);
  assert.equal(out.lines[0].text, "雨下了一整夜");
  assert.equal(out.lines[0].translation, "雨下了一整夜");
  assert.equal(out.lines[0].words.length, 6);
  assert.deepEqual(out.lines[0].words[1], { start: 1500, end: 2000, text: "下" });
  assert.equal(out.lines[1].text, "纯音乐，请欣赏");
  assert.equal(out.lines[1].words, undefined);
  assert.equal(out.lines[1].translation, "纯音乐，请欣赏");
  assert.match(out.lrc, /^\[00:01\.00\]雨下了一整夜\n\[00:05\.00\]纯音乐，请欣赏$/);
  assert.match(out.translation, /^\[00:01\.00\]雨下了一整夜/);
});

test("lyrics is empty when the track has no lyric", async () => {
  const { mod } = await loadPlugin({
    handler: () => trackV2("1001", { lyric: { content: "" } }),
  });
  assert.deepEqual(await mod.lyrics({ id: "1001" }), { lrc: "" });
});

test("album page maps album info and its tracks", async () => {
  const { mod, calls } = await loadPlugin({
    handler: (url) => {
      assert.ok(isApi(url));
      assert.equal(url.pathname, "/luna/albums/2002");
      assert.equal(url.searchParams.get("ignore_tracks"), "false");
      return {
        album_info: {
          id: "2002", name: "叶惠美", url_cover: img("alb-cover"), release_date: 1059667200,
          artists: [{ id: "3002", name: "周杰伦" }], count_tracks: 2,
        },
        tracks: [lunaTrack("1", { name: "以父之名" }), lunaTrack("2", { name: "晴天" })],
      };
    },
  });
  const out = await mod.album({ id: "2002" });
  assert.equal(out.album.id, "2002");
  assert.equal(out.album.name, "叶惠美");
  assert.equal(out.album.released, "2003-08-01");
  assert.equal(out.album.artists[0].name, "周杰伦");
  assert.equal(out.tracks.length, 2);
  assert.equal(out.tracks[1].name, "晴天");
  assert.match(calls[0].headers["User-Agent"], /com\.luna\.music/);
});

test("artist page merges hot lists with the paged tracks and albums", async () => {
  const { mod, calls } = await loadPlugin({
    handler: (url) => {
      if (url.pathname === "/luna/artists/3001") {
        assert.equal(url.searchParams.get("locate_item_id"), "");
        return {
          artist_info: {
            id: "3001", name: "林俊杰", count_tracks: 205, count_albums: 32,
            url_avatar: img("lin"), artist_profile: { intro: "新加坡歌手" },
          },
          hot_tracks: [lunaTrack("1", { name: "江南" })],
          hot_albums: [{ id: "2002", name: "第二天堂", url_cover: img("alb2") }],
        };
      }
      if (url.pathname === "/luna/artists/3001/tracks") {
        assert.equal(url.searchParams.get("cursor"), "0");
        return { tracks: [lunaTrack("1", { name: "江南" }), lunaTrack("2", { name: "美人鱼" })], has_more: true, next_cursor: "50" };
      }
      if (url.pathname === "/luna/artists/3001/albums") {
        return {
          albums: [
            { id: "2002", name: "第二天堂", url_cover: img("alb2") },
            { id: "2003", name: "编号89757", url_cover: img("alb3"), release_date: 1112313600 },
          ],
        };
      }
      throw new Error("unexpected " + url);
    },
  });
  const out = await mod.artist({ id: "3001" });
  assert.equal(out.artist.id, "3001");
  assert.equal(out.artist.brief, "新加坡歌手");
  assert.deepEqual(out.tracks.map((t) => t.name), ["江南", "美人鱼"]);
  assert.deepEqual(out.albums.map((a) => a.name), ["第二天堂", "编号89757"]);
  assert.equal(out.albums[1].released, "2005-04-01");
  assert.equal(calls.length, 3);
});

test("playlist pages through media_resources and removes duplicates", async () => {
  const { mod, calls } = await loadPlugin({
    handler: (url, init) => {
      assert.ok(isApi(url));
      assert.equal(url.pathname, "/luna/playlist/detail");
      assert.equal(url.searchParams.get("device_platform"), "windows");
      const body = JSON.parse(init.body);
      assert.equal(body.playlist_id, "4001");
      assert.equal(body.count, 100);
      if (body.cursor === "0") {
        return {
          playlist: { id: "4001", title: "精选", desc: "好歌", url_cover: img("pl-cover"), count_tracks: 3, owner: { nickname: "小明" } },
          media_resources: [
            { entity: { track_wrapper: { track: lunaTrack("1", { name: "A" }) } } },
            { entity: { track_wrapper: { track: lunaTrack("2", { name: "B" }) } } },
          ],
          has_more: true,
          next_cursor: "100",
        };
      }
      if (body.cursor === "100") {
        return {
          media_resources: [
            { entity: { track_wrapper: { track: lunaTrack("3", { name: "C" }) } } },
            { entity: { track_wrapper: { track: lunaTrack("1", { name: "A" }) } } },
          ],
          has_more: false,
          next_cursor: "",
        };
      }
      throw new Error("unexpected cursor " + body.cursor);
    },
  });
  const out = await mod.playlist({ id: "4001" });
  assert.equal(out.id, "4001");
  assert.equal(out.name, "精选");
  assert.equal(out.description, "好歌");
  assert.equal(out.owner, "小明");
  assert.equal(out.trackCount, 3);
  assert.deepEqual(out.tracks.map((t) => t.name), ["A", "B", "C"]);
  assert.equal(calls.length, 2);
  assert.match(calls[0].headers["User-Agent"], /^LunaPC\//);
});

test("chart playlists open through the chart endpoint", async () => {
  const { mod } = await loadPlugin({
    handler: (url) => {
      assert.equal(url.pathname, "/luna/charts/7036");
      return {
        chart: {
          id: "7036", title: "热歌榜", count_tracks: 2,
          style: { desc: "每日更新", bg_url: img("bg") },
          track_ranks: [
            { rank: { rank: 1 }, track: lunaTrack("11", { name: "葡萄成熟时" }) },
            { rank: { rank: 2 }, track: lunaTrack("12", { name: "富士山下" }) },
          ],
        },
      };
    },
  });
  const out = await mod.playlist({ id: "chart-7036" });
  assert.equal(out.id, "chart-7036");
  assert.equal(out.name, "热歌榜");
  assert.equal(out.description, "每日更新");
  assert.equal(out.trackCount, 2);
  assert.equal(out.tracks.length, 2);
  assert.match(out.imageUrl, /bg~tplv-b829550vbb-crop-center:400:400\.jpg$/);
});

test("vip tracks are badged as preview for anonymous listeners", async () => {
  const { mod } = await loadPlugin({
    handler: (url) => {
      if (url.pathname === "/luna/media") {
        return {
          media: [
            { entity: { track_wrapper: { track: lunaTrack("1", { label_info: { only_vip_playable: true } }) } } },
            { entity: { track_wrapper: { track: lunaTrack("2") } } },
          ],
        };
      }
      throw new Error("unexpected " + url);
    },
  });
  const out = await mod.cloudy.library.details({ ids: ["1", "2"] });
  assert.deepEqual(out[0].badges, ["vip", "preview"]);
  assert.equal(out[1].badges, undefined);
});
