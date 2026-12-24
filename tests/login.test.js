import test from "node:test";
import assert from "node:assert/strict";
import { loadPlugin, img, lunaTrack } from "./harness.js";

const isApi = (url) => url.hostname === "api.qishui.com";

test("signIn shows the QR image, polls, stores the session and returns the profile", async () => {
  let polls = 0;
  const { mod, prompts, events, calls, secrets, storage } = await loadPlugin({
    secrets: true,
    handler: (url, init) => {
      if (url.pathname === "/passport/web/get_qrcode/") {
        assert.equal(url.searchParams.get("aid"), "386088");
        assert.equal(url.searchParams.get("passport_jssdk_version"), "4.2.3");
        assert.equal(url.searchParams.get("passport_jssdk_type"), "lite");
        assert.equal(url.searchParams.get("account_sdk_source"), "web");
        assert.equal(url.searchParams.get("device_platform"), "PC");
        assert.equal(url.searchParams.get("version_name"), "3.7.0");
        assert.ok(url.searchParams.get("device_id"));
        assert.equal(init.headers["user-agent"], "LunaPC/3.7.0(official)");
        return {
          __response: {
            status: 200,
            body: { data: { error_code: 0, qrcode: "data:image/png;base64,AAAA", token: "tok-1", expire_time: Math.floor(Date.now() / 1000) + 300 } },
            cookies: ["passport_csrf_token=csrf1; Path=/; Domain=.qishui.com"],
          },
        };
      }
      if (url.pathname === "/passport/web/check_qrconnect/") {
        polls += 1;
        assert.equal(init.method, "POST");
        assert.equal(init.headers["user-agent"], "LunaPC/3.7.0(official)");
        assert.match(init.headers.cookie, /passport_csrf_token=csrf1/);
        assert.equal(url.searchParams.get("passport_jssdk_version"), "4.2.3");
        assert.equal(url.searchParams.get("passport_jssdk_type"), "lite");
        assert.match(init.body, /token=tok-1/);
        if (polls === 1) return { data: { error_code: 0, status: "scanned" } };
        return {
          __response: {
            status: 200,
            body: { data: { error_code: 0, status: "confirmed" } },
            cookies: ["sessionid=sess1; Path=/; Domain=.qishui.com", "sessionid_ss=sess1; Path=/; Domain=.qishui.com"],
          },
        };
      }
      if (url.pathname === "/luna/pc/me") {
        assert.match(init.headers.Cookie, /sessionid=sess1/);
        assert.match(init.headers.Cookie, /passport_csrf_token=csrf1/);
        return {
          my_info: {
            id: "123456789",
            nickname: "小汽水",
            medium_avatar_url: { uri: "aweme-avatar/a", urls: ["https://p11.douyinpic.com/aweme/720x720/a.jpeg"] },
          },
        };
      }
      throw new Error("unexpected " + url);
    },
  });

  const profile = await mod.signIn({});
  assert.deepEqual(profile, { id: "123456789", name: "小汽水", imageUrl: "https://p11.douyinpic.com/aweme/720x720/a.jpeg" });
  assert.equal(polls, 2);
  assert.equal(prompts.length, 4);
  assert.equal(prompts[0].text, "正在获取汽水音乐登录二维码…");
  assert.equal(prompts[1].qrImage, "data:image/png;base64,AAAA");
  assert.match(prompts[1].text, /汽水音乐或抖音/);
  assert.equal(prompts[2].qrImage, "data:image/png;base64,AAAA");
  assert.equal(prompts[2].scanned, true);
  assert.equal(prompts[3].text, "登录成功");

  assert.match(secrets.get("session"), /sessionid=sess1/);
  assert.match(secrets.get("session"), /sessionid_ss=sess1/);
  assert.equal(storage.get("session"), undefined);
  assert.equal(storage.get("lastAuth").result, "ok");
  assert.ok(events.some((e) => e.topic === "accountChanged"));

  // A signed-in account reads its profile with the stored cookie.
  const before = calls.length;
  const me = await mod.account({});
  assert.equal(me.id, "123456789");
  assert.equal(calls.length, before + 1);

  const report = await mod.action({ key: "diagnose" });
  assert.match(report, /账号：已登录 小汽水（UID 12\*\*\*\*89）/);
  assert.match(report, /Cloudy 钥匙串/);
  assert.match(report, /插件版本：1\.0\.2/);
  assert.doesNotMatch(report, /sess1/);

  await mod.signOut();
  assert.equal(secrets.get("session"), undefined);
  assert.equal(storage.get("lastAuth").result, "signout");
  const after = calls.length;
  assert.equal(await mod.account({}), null);
  assert.equal(calls.length, after);
});

test("account clears an expired session and notifies Cloudy", async () => {
  const { mod, events, calls, secrets, storage } = await loadPlugin({
    secrets: true,
    storage: { session: "sessionid=old; sessionid_ss=old" },
    handler: (url) => {
      assert.equal(url.pathname, "/luna/pc/me");
      return { status_code: 1000016, status_info: { status_msg: "登录状态已失效，请重新登录" } };
    },
  });
  assert.equal(await mod.account({}), null);
  assert.equal(secrets.get("session"), undefined);
  assert.equal(storage.get("session"), undefined);
  assert.equal(storage.get("lastAuth").result, "expired");
  assert.ok(events.some((e) => e.topic === "accountChanged"));
  const before = calls.length;
  assert.equal(await mod.account({}), null);
  assert.equal(calls.length, before);
});

test("signIn rejects an expired QR code and records the failure", async () => {
  let polls = 0;
  const { mod, prompts, secrets, storage } = await loadPlugin({
    secrets: true,
    handler: (url) => {
      if (url.pathname === "/passport/web/get_qrcode/") {
        return { data: { error_code: 0, qrcode: "data:image/png;base64,AAAA", token: "tok-2", expire_time: Math.floor(Date.now() / 1000) + 300 } };
      }
      if (url.pathname === "/passport/web/check_qrconnect/") {
        polls += 1;
        return { data: { error_code: 0, status: "expired" } };
      }
      throw new Error("unexpected " + url);
    },
  });
  await assert.rejects(() => mod.signIn({}), /二维码已过期/);
  assert.equal(polls, 1);
  assert.equal(prompts.length, 2);
  assert.equal(secrets.get("session"), undefined);
  assert.equal(storage.get("lastAuth").result, "failed");
});

test("signIn runs the verification helper after 2046 and resends with biz_params", async () => {
  const pollBodies = [];
  const pollQueries = [];
  let polls = 0;
  let helperPayload = null;
  let helperCommand = "";
  let helperArgs = [];
  let lines = 0;
  const spawn = (command, args) => {
    helperCommand = command;
    helperArgs = args || [];
    return {
      write(data) { helperPayload = JSON.parse(data); },
      closeStdin() {},
      kill() {},
      errorOutput: () => "",
      async readLine() {
        lines += 1;
        if (lines === 1) return JSON.stringify({ status: true, message: "" });
        return null;
      },
    };
  };
  const { mod, prompts, secrets, storage } = await loadPlugin({
    secrets: true,
    spawn,
    handler: (url, init) => {
      if (url.pathname === "/service/2/desktop/device_register/") {
        return { device_id_str: "735997607287352", install_id_str: "735997607291448", device_token: "tok", ssid: "ssid-1" };
      }
      if (url.pathname === "/passport/web/get_qrcode/") {
        return {
          __response: {
            status: 200,
            body: { data: { error_code: 0, qrcode: "data:image/png;base64,AAAA", token: "tok-v", expire_time: Math.floor(Date.now() / 1000) + 300 } },
            cookies: ["passport_csrf_token=csrf9; Path=/; Domain=.qishui.com"],
          },
        };
      }
      if (url.pathname === "/passport/web/check_qrconnect/") {
        polls += 1;
        pollQueries.push(Object.fromEntries(url.searchParams));
        pollBodies.push(Object.fromEntries(new URLSearchParams(init.body)));
        if (polls === 1) {
          return { data: { error_code: 2046, verify_portrait_id: "portrait-1", verify_from: "verify", url: "https://verify.example/uc.js", biz_params: { biz_key: "bizval" }, event_params: { verify_reason: "login" }, verify_scene: "passport" } };
        }
        assert.equal(url.searchParams.get("isResend"), "true");
        const form = new URLSearchParams(init.body);
        assert.equal(form.get("biz_key"), "bizval");
        assert.equal(form.get("token"), "tok-v");
        assert.equal(init.headers["x-tt-passport-verify-portrait"], storage.get("portrait"));
        return {
          __response: {
            status: 200,
            body: { data: { error_code: 0, status: "confirmed" } },
            cookies: ["sessionid=vsess; Path=/; Domain=.qishui.com"],
          },
        };
      }
      if (url.pathname === "/luna/pc/me") {
        assert.match(init.headers.Cookie, /sessionid=vsess/);
        return { my_info: { id: "888", nickname: "验证用户" } };
      }
      throw new Error("unexpected " + url);
    },
  });

  const profile = await mod.signIn({});
  assert.deepEqual(profile, { id: "888", name: "验证用户" });
  assert.equal(polls, 2);
  assert.equal(pollQueries[0].isResend, undefined);
  assert.equal(helperCommand, "bin/qishui-verify.exe");
  assert.ok(Array.isArray(helperArgs));
  assert.ok(helperPayload, "helper received a payload");
  assert.equal(helperPayload.decision.verify_portrait_id, "portrait-1");
  assert.equal(helperPayload.decision.biz_params.biz_key, "bizval");
  assert.equal(helperPayload.decision.verify_from, "verify");
  assert.equal(helperPayload.decision.url, "https://verify.example/uc.js");
  assert.equal(helperPayload.generalParams.device_id, "735997607287352");
  assert.equal(helperPayload.generalParams.install_id, "735997607291448");
  assert.equal(helperPayload.generalParams.version_code, "3.7.0");
  assert.equal(storage.get("device").registered, true);
  assert.equal(storage.get("device").did, "735997607287352");
  assert.equal(storage.get("device").cdid.length > 10, true);
  assert.ok(storage.get("portrait").endsWith(".login"));
  const texts = prompts.map((p) => p.text || "");
  assert.ok(texts.some((x) => /安全验证/.test(x)));
  assert.match(pollBodies[1].biz_key, /bizval/);
  assert.match(secrets.get("session"), /sessionid=vsess/);
});

test("signIn reports a cancelled or failed verification helper", async () => {
  let polls = 0;
  const spawn = () => ({
    write() {}, closeStdin() {}, kill() {}, errorOutput: () => "",
    async readLine() { return JSON.stringify({ status: false, message: "用户取消二次验证" }); },
  });
  const { mod, storage } = await loadPlugin({
    secrets: true,
    spawn,
    handler: (url) => {
      if (url.pathname === "/service/2/desktop/device_register/") return { device_id_str: "1", install_id_str: "2" };
      if (url.pathname === "/passport/web/get_qrcode/") {
        return { __response: { status: 200, body: { data: { error_code: 0, qrcode: "data:image/png;base64,AAAA", token: "tok-f", expire_time: Math.floor(Date.now() / 1000) + 300 } }, cookies: [] } };
      }
      if (url.pathname === "/passport/web/check_qrconnect/") {
        polls += 1;
        return { data: { error_code: 2046, verify_portrait_id: "p-1", verify_from: "verify", url: "https://verify.example/uc.js" } };
      }
      throw new Error("unexpected " + url);
    },
  });
  await assert.rejects(() => mod.signIn({}), (error) => error.code === "refused" && /取消安全验证/.test(error.message));
  assert.equal(polls, 1);
  const last = storage.get("lastAuth");
  assert.equal(last.result, "failed");
  assert.equal(last.code, "2046");
  assert.equal(last.stage, "verify");
});

test("signIn keeps the service message, stage and code when confirmation is refused", async () => {
  const { mod, storage, prompts } = await loadPlugin({
    secrets: true,
    handler: (url) => {
      if (url.pathname === "/passport/web/get_qrcode/") {
        return { data: { error_code: 0, qrcode: "data:image/png;base64,AAAA", token: "tok-busy", expire_time: Math.floor(Date.now() / 1000) + 300 } };
      }
      if (url.pathname === "/passport/web/check_qrconnect/") {
        return { data: { error_code: 7, description: "系统繁忙，请重启应用或刷新页面后重试" } };
      }
      throw new Error("unexpected " + url);
    },
  });
  await assert.rejects(() => mod.signIn({}), /系统繁忙/);
  assert.equal(prompts.length, 2);
  const last = storage.get("lastAuth");
  assert.equal(last.result, "failed");
  assert.equal(last.stage, "poll");
  assert.equal(last.code, "7");
  assert.equal(last.message, "系统繁忙，请重启应用或刷新页面后重试");
});

test("signIn stops when the listener cancels", async () => {
  const controller = new AbortController();
  controller.abort();
  const { mod, storage } = await loadPlugin({
    secrets: true,
    handler: () => {
      throw new Error("should not be reached");
    },
  });
  await assert.rejects(() => mod.signIn({ signal: controller.signal }), (error) => error.code === "canceled");
  assert.equal(storage.get("lastAuth").result, "canceled");
});

test("signIn explains when secondary verification needs the helper but spawning is unavailable", async () => {
  const { mod, prompts } = await loadPlugin({
    secrets: true,
    handler: (url) => {
      if (url.pathname === "/passport/web/get_qrcode/") {
        return { data: { error_code: 0, qrcode: "data:image/png;base64,AAAA", token: "tok-3", expire_time: Math.floor(Date.now() / 1000) + 300 } };
      }
      if (url.pathname === "/passport/web/check_qrconnect/") {
        return { data: { error_code: 2046, description: "需要验证", status: "new" } };
      }
      throw new Error("unexpected " + url);
    },
  });
  await assert.rejects(() => mod.signIn({}), (error) => error.code === "unavailable" && /安全验证辅助程序/.test(error.message));
  assert.equal(prompts.length, 3);
  assert.match(prompts[2].text, /安全验证/);
});

test("library needs a session and reports what is missing", async () => {
  const { mod, calls } = await loadPlugin({ secrets: true, handler: () => { throw new Error("should not fetch"); } });
  assert.deepEqual(await mod.cloudy.library.userPlaylists({}), { made: [], saved: [] });
  assert.deepEqual(await mod.cloudy.library.likedIds({}), []);
  assert.deepEqual(await mod.isLiked({ ids: ["1", "2"] }), { "1": false, "2": false });
  await assert.rejects(() => mod.liked({}), (error) => error.code === "signIn");
  await assert.rejects(() => mod.like({ id: "1", on: true }), (error) => error.code === "signIn");
  await assert.rejects(() => mod.createPlaylist({ name: "x" }), (error) => error.code === "signIn");
  await assert.rejects(() => mod.playlists({}), (error) => error.code === "signIn");
  assert.equal(calls.length, 0);

  const report = await mod.action({ key: "diagnose" });
  assert.match(report, /账号：未登录/);
  assert.match(report, /凭据：无/);
  assert.doesNotMatch(report, /登录凭证/);
  await assert.rejects(() => mod.action({ key: "nope" }), (error) => error.code === "unsupported");
});

test("library reads playlists, liked songs, and performs writes with the session", async () => {
  const seen = [];
  const { mod } = await loadPlugin({
    secrets: true,
    storage: { session: "sessionid=lib; sessionid_ss=lib" },
    handler: (url, init) => {
      const body = init.body ? JSON.parse(init.body) : null;
      seen.push({ path: url.pathname, method: init.method, query: Object.fromEntries(url.searchParams), body, cookie: init.headers.Cookie || "" });
      if (url.pathname === "/luna/pc/me/playlist" && init.method === "GET") {
        return {
          playlists: [
            { id: "9001", title: "我喜欢的音乐", type: 1, count_tracks: 2, url_cover: img("liked") },
            { id: "9002", title: "我的歌单", type: 2, count_tracks: 1, owner: { nickname: "我" } },
          ],
          has_more: false,
        };
      }
      if (url.pathname === "/luna/playlist/detail") {
        if (body.playlist_id === "9001") {
          return {
            playlist: { id: "9001", title: "我喜欢的音乐", count_tracks: 2 },
            media_resources: [
              { entity: { track_wrapper: { track: lunaTrack("1", { name: "喜欢的歌" }) } } },
              { entity: { track_wrapper: { track: lunaTrack("2", { name: "第二首" }) } } },
            ],
            has_more: false,
            next_cursor: "",
          };
        }
        return { playlist: { id: body.playlist_id, title: "我的歌单", count_tracks: 1 }, media_resources: [], has_more: false };
      }
      if (url.pathname === "/luna/pc/me/collection/media" && init.method === "POST") return { status_info: {} };
      if (url.pathname === "/luna/pc/me/collection/media/delete") return { status_info: {} };
      if (url.pathname === "/luna/pc/me/playlist" && init.method === "POST") return { playlist: { id: "9003", title: "新歌单", type: 2, count_tracks: 0 } };
      if (url.pathname === "/luna/pc/me/playlist/update") return { status_info: {} };
      if (url.pathname === "/luna/pc/me/playlist/delete") return { status_info: {} };
      if (url.pathname === "/luna/pc/me/playlist/media/append") return { status_info: {} };
      if (url.pathname === "/luna/pc/me/playlist/media/delete") return { status_info: {} };
      throw new Error("unexpected " + url.pathname);
    },
  });

  const lists = await mod.playlists({});
  assert.deepEqual(lists.map((p) => [p.id, p.fixed === true, p.mine === true]), [["9001", true, true], ["9002", false, true]]);
  assert.equal(lists[0].name, "我喜欢的音乐");
  assert.match(seen[0].cookie, /sessionid=lib/);
  assert.equal(seen[0].query.device_platform, "windows");

  const lib = await mod.cloudy.library.userPlaylists({});
  assert.equal(lib.made.length, 2);
  assert.equal(lib.made[0].fixed, true);
  assert.deepEqual(lib.saved, []);

  const page = await mod.liked({ offset: 0 });
  assert.deepEqual(page.tracks.map((t) => t.name), ["喜欢的歌", "第二首"]);
  assert.equal(page.total, 2);
  assert.equal(page.more, false);

  const likedIds = await mod.cloudy.library.likedIds({});
  assert.deepEqual(likedIds, ["1", "2"]);
  assert.deepEqual(await mod.isLiked({ ids: ["1", "99"] }), { "1": true, "99": false });

  await mod.like({ id: "3", on: true });
  await mod.like({ id: "3", on: false });
  const likeOn = seen.find((c) => c.path === "/luna/pc/me/collection/media" && c.method === "POST" && c.body);
  assert.deepEqual(likeOn.body, { scene: "track", collect_action: 1, media: [{ id: "3", type: "track" }] });
  const likeOff = seen.find((c) => c.path === "/luna/pc/me/collection/media/delete");
  assert.deepEqual(likeOff.body, { media: [{ id: "3", type: "track" }] });

  const created = await mod.createPlaylist({ name: "新歌单" });
  assert.equal(created.id, "9003");
  assert.equal(created.mine, true);
  await mod.renamePlaylist({ id: "9003", name: "改名" });
  await mod.addToPlaylist({ id: "9002", trackIds: ["1", "2", "1"] });
  await mod.removeFromPlaylist({ id: "9002", trackIds: ["1"] });
  await mod.deletePlaylist({ id: "9003" });
  assert.deepEqual(seen.find((c) => c.path === "/luna/pc/me/playlist/update").body, { playlist_id: "9003", name: "改名" });
  assert.deepEqual(seen.find((c) => c.path === "/luna/pc/me/playlist/media/append").body, {
    playlist_id: "9002", media: [{ id: "1", type: "track" }, { id: "2", type: "track" }],
  });
  assert.deepEqual(seen.find((c) => c.path === "/luna/pc/me/playlist/delete").body, { playlist_ids: ["9003"] });
});

test("a write that hits an expired session clears the login", async () => {
  const { mod, secrets, events, storage } = await loadPlugin({
    secrets: true,
    storage: { session: "sessionid=old" },
    handler: () => ({ status_code: 1000016, status_info: { status_msg: "登录状态已失效，请重新登录" } }),
  });
  await assert.rejects(() => mod.like({ id: "1", on: true }), (error) => error.code === "signIn");
  assert.equal(secrets.get("session"), undefined);
  assert.equal(storage.get("lastAuth").result, "expired");
  assert.ok(events.some((e) => e.topic === "accountChanged"));
});
