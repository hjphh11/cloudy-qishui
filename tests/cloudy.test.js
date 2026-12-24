import test from "node:test";
import assert from "node:assert/strict";
import { loadPlugin, img, carTrack, carEnvelope, lunaTrack, trackV2 } from "./harness.js";

const isApi = (url) => url.hostname === "api.qishui.com";

function feedItem(id, name, over = {}) {
  return { id, type: "track", entity: { track_wrapper: { track: lunaTrack(id, { name, ...over }) } } };
}

test("discover.daily and radio.fm read the PC feed and accumulate distinct tracks", async () => {
  const { mod, calls } = await loadPlugin({
    handler: (url, init) => {
      assert.ok(isApi(url));
      assert.equal(url.pathname, "/luna/pc/feed/song-tab");
      assert.equal(url.searchParams.get("device_platform"), "windows");
      const body = JSON.parse(init.body);
      assert.equal(body.feed_mode, "track");
      if (body.played_media.length === 0) return { has_more: true, items: [feedItem("1", "推歌A"), feedItem("2", "推歌B")] };
      if (body.played_media.length === 2) return { has_more: true, items: [feedItem("3", "推歌C"), feedItem("2", "推歌B")] };
      return { has_more: true, items: [feedItem("3", "推歌C")] };
    },
  });

  const daily = await mod.cloudy.discover.daily();
  assert.deepEqual(daily.map((t) => t.name), ["推歌A", "推歌B", "推歌C"]);
  assert.equal(daily[0].id, "1");
  assert.equal(calls.length, 3);
  // The seed reports the already collected tracks as played.
  const lastBody = JSON.parse(calls[2].body);
  assert.deepEqual(lastBody.played_media.map((p) => p.media_id), ["1", "2", "3"]);

  const fm = await mod.cloudy.radio.fm({ mode: "DEFAULT" });
  assert.ok(fm.length >= 1);
  assert.equal(fm[0].thread, "track:1");
});

test("discover.recommended and charts reuse one PC discover response", async () => {
  const { mod, calls } = await loadPlugin({
    handler: (url, init) => {
      assert.equal(url.pathname, "/luna/pc/discover");
      assert.equal(url.searchParams.get("device_platform"), "windows");
      assert.equal(init.method, "POST");
      assert.equal(init.body, "{}");
      return {
        blocks: [
          {
            type: "discover_feed_playlist",
            title: "歌单推荐",
            inner_block: [
              {
                type: "discover_playlist",
                resources: [
                  {
                    entity: {
                      playlist: {
                        base_info: { id: "5001", title: "华语精选", desc: "好歌", owner_id: "x" },
                        display_info: { url_cover: img("pl-1") },
                        resource_cnt: { track_cnt: 25 },
                      },
                    },
                  },
                ],
              },
            ],
          },
          {
            type: "discover_top_song_list",
            inner_block: [
              {
                type: "discover_track_top_list",
                inner_block_id: "7036",
                title: "热歌榜",
                desc: "每日更新",
                resources: [
                  { entity: { ranked_track: { rank: { rank: 1 }, track: lunaTrack("101", { name: "葡萄成熟时" }) } } },
                  { entity: { ranked_track: { rank: { rank: 2 }, track: lunaTrack("102", { name: "富士山下" }) } } },
                ],
              },
            ],
          },
        ],
      };
    },
  });

  const playlists = await mod.cloudy.discover.recommended();
  assert.equal(playlists.length, 1);
  assert.equal(playlists[0].id, "5001");
  assert.equal(playlists[0].name, "华语精选");
  assert.equal(playlists[0].trackCount, 25);

  const charts = await mod.cloudy.discover.charts();
  assert.equal(charts.length, 1);
  assert.equal(charts[0].id, "chart-7036");
  assert.equal(charts[0].name, "热歌榜");
  assert.equal(charts[0].description, "每日更新");
  assert.equal(charts[0].trackCount, 2);
  assert.deepEqual(charts[0].preview, [
    { first: "葡萄成熟时", second: "哇欣" },
    { first: "富士山下", second: "哇欣" },
  ]);
  assert.equal(calls.length, 1);
});

test("discover.featured uses the playlist square and category searches playlists", async () => {
  let carBody = null;
  const { mod } = await loadPlugin({
    handler: (url, init) => {
      if (url.pathname === "/luna/feed/playlist-square") {
        const body = JSON.parse(init.body);
        assert.equal(body.category_id, 0);
        return {
          items: [
            { entity: { playlist: { base_info: { id: "6001", title: "欧美精选", desc: "" }, display_info: { url_cover: img("sq") }, resource_cnt: { track_cnt: 30 } } } },
          ],
        };
      }
      if (url.hostname === "open.douyin.com") {
        carBody = JSON.parse(init.body);
        return carEnvelope("playlists", [
          { entity: { playlist: { base_info: { id: "6002", title: "电子舞曲", desc: "嗨" }, display_info: { url_cover: img("el") }, resource_cnt: { track_cnt: 42 } } } },
        ]);
      }
      throw new Error("unexpected " + url);
    },
  });

  const featured = await mod.cloudy.discover.featured({ limit: 10 });
  assert.equal(featured.length, 1);
  assert.equal(featured[0].id, "6001");
  const high = await mod.cloudy.discover.highQuality({ limit: 5 });
  assert.equal(high[0].name, "欧美精选");

  const category = await mod.cloudy.discover.category({ category: "电子", limit: 10 });
  assert.equal(carBody.q, "电子");
  assert.equal(carBody.search_type, "playlist");
  assert.equal(category.length, 1);
  assert.equal(category[0].name, "电子舞曲");
  assert.deepEqual(await mod.cloudy.discover.category({ category: " " }), []);
});

test("discover.suggestions combines tracks, artists, albums and playlists", async () => {
  const { mod, calls } = await loadPlugin({
    handler: (url, init) => {
      const body = JSON.parse(init.body);
      if (body.search_type === "track") {
        return carEnvelope("tracks", [
          carTrack({ base: { id: "1", name: "晴天", duration_ms: 1 }, related: { album_link: { id: "al1", name: "叶惠美" }, artist_links: [{ id: "a1", name: "周杰伦" }] } }),
        ]);
      }
      if (body.search_type === "artist") {
        return carEnvelope("artists", [{ entity: { artist: { base_info: { id: "a1", name: "周杰伦" } } } }]);
      }
      if (body.search_type === "playlist") {
        return carEnvelope("playlists", [{ entity: { playlist: { base_info: { id: "p1", title: "周杰伦合集" }, display_info: { url_cover: img("p") }, resource_cnt: { track_cnt: 3 } } } }]);
      }
      throw new Error("unexpected kind " + body.search_type);
    },
  });
  const out = await mod.cloudy.discover.suggestions({ query: "周杰伦" });
  assert.equal(calls.length, 3);
  assert.deepEqual(out.order, ["tracks", "artists", "albums", "playlists"]);
  assert.equal(out.tracks[0].name, "晴天");
  assert.equal(out.artists[0].name, "周杰伦");
  assert.equal(out.albums[0].id, "al1");
  assert.equal(out.playlists[0].name, "周杰伦合集");
  assert.deepEqual(await mod.cloudy.discover.suggestions({ query: "" }), {});
});

test("radio.heartMode asks for related media and leaves the seed out", async () => {
  const { mod, calls } = await loadPlugin({
    handler: (url, init) => {
      assert.equal(url.pathname, "/luna/media/related");
      const body = JSON.parse(init.body);
      assert.deepEqual(body.media_list, [{ id: "1001", type: "track" }]);
      assert.equal(body.scene_name, "search");
      return {
        has_more: false,
        items: [
          { entity: { track_wrapper: { track: lunaTrack("1001", { name: "种子" }) } } },
          { entity: { track_wrapper: { track: lunaTrack("1002", { name: "相似歌" }) } } },
        ],
      };
    },
  });
  const out = await mod.cloudy.radio.heartMode({ song: "qishui:1001", start: "1001", playlist: "p" });
  assert.deepEqual(out.map((t) => t.id), ["1002"]);
  assert.equal(calls.length, 1);
});

test("threads.comments maps comments and puts the top three in hot", async () => {
  const { mod } = await loadPlugin({
    handler: (url) => {
      assert.equal(url.pathname, "/luna/pc/comments");
      assert.equal(url.searchParams.get("group_id"), "1001");
      assert.equal(url.searchParams.get("group_type"), "0");
      if (url.searchParams.get("cursor") === "0") assert.equal(url.searchParams.get("count"), "10");
      else {
        assert.equal(url.searchParams.get("cursor"), "10");
        assert.equal(url.searchParams.get("count"), "5");
      }
      return {
        comments: [1, 2, 3, 4].map((i) => ({
          id: "c" + i,
          content: "评论" + i,
          count_digged: i,
          time_created: 1700000000 + i,
          user: {
            id: "u" + i,
            nickname: "用户" + i,
            medium_avatar_url: { uri: "aweme-avatar/x" + i, urls: ["https://p11.douyinpic.com/aweme/720x720/x" + i + ".jpeg?from=1"] },
          },
        })),
        count: 88,
        cursor: "10",
        has_more: true,
      };
    },
  });
  const page = await mod.cloudy.threads.comments({ thread: "track:1001", offset: 0, limit: 10 });
  assert.equal(page.comments.length, 4);
  assert.equal(page.total, 88);
  assert.equal(page.more, true);
  assert.equal(page.hot.length, 3);
  assert.equal(page.comments[0].author, "用户1");
  assert.equal(page.comments[0].text, "评论1");
  assert.equal(page.comments[0].avatarUrl, "https://p11.douyinpic.com/aweme/720x720/x1.jpeg?from=1");
  assert.equal(page.comments[0].time, 1700000001000);
  assert.equal(page.comments[0].likes, 1);
  assert.equal(page.comments[0].authorId, "u1");

  const own = await mod.comments({ trackId: "1001", offset: 10, limit: 5 });
  assert.equal(own.comments.length, 4);
  assert.equal(own.hot, undefined);
});

test("threads.comments rejects a malformed thread", async () => {
  const { mod } = await loadPlugin({ handler: () => { throw new Error("should not fetch"); } });
  await assert.rejects(() => mod.cloudy.threads.comments({ thread: "bad" }), (error) => error.code === "unavailable");
});

test("download.stream returns the same playable stream as stream", async () => {
  const { mod } = await loadPlugin({
    handler: (url) => {
      if (url.pathname === "/luna/h5/track_v2") return trackV2(url.searchParams.get("track_id"));
      if (url.pathname === "/luna/media") {
        return {
          media: [1, 2, 3].map((i) => ({ entity: { track_wrapper: { track: lunaTrack(String(i), { name: "T" + i }) } } })),
        };
      }
      if (url.pathname === "/luna/artists/3001/tracks") {
        return { tracks: [lunaTrack("1", { name: "江南" })], has_more: true, next_cursor: "50" };
      }
      if (url.pathname === "/luna/artists/3001/albums") {
        return { albums: [{ id: "2002", name: "第二天堂", url_cover: img("a2") }] };
      }
      if (url.pathname === "/luna/playlist/detail") {
        return {
          playlist: { id: "7001", title: "我的歌单", count_tracks: 2, owner: { nickname: "我" } },
          media_resources: [],
          has_more: false,
        };
      }
      throw new Error("unexpected " + url);
    },
  });

  const out = await mod.cloudy.download.stream({ id: "1001", quality: "highest" });
  assert.equal(out.quality, "highest");
  assert.match(out.url, /main-highest\.m4a/);

  const details = await mod.cloudy.library.details({ ids: ["3", "1"] });
  assert.deepEqual(details.map((t) => t.id), ["3", "1"]);
  assert.equal(details[0].name, "T3");

  const songs = await mod.cloudy.library.artistSongs({ id: "3001", limit: 50, offset: 0 });
  assert.equal(songs.tracks[0].name, "江南");
  assert.equal(songs.more, true);
  assert.equal(songs.next, "50");

  const albums = await mod.cloudy.library.artistAlbums({ id: "3001" });
  assert.equal(albums.albums[0].name, "第二天堂");
  assert.equal(albums.more, false);

  const summary = await mod.cloudy.library.summary({ id: "7001" });
  assert.equal(summary.id, "7001");
  assert.equal(summary.name, "我的歌单");
  assert.equal(summary.tracks, undefined);
});

test("radio.fm reports unavailable when the feed is empty", async () => {
  const { mod } = await loadPlugin({ handler: () => ({ items: [], has_more: false }) });
  await assert.rejects(() => mod.cloudy.radio.fm({}), (error) => error.code === "unavailable");
});
