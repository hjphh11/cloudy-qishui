// A fake host for the plugin, in the shape Cloudy gives one: host, fetch and
// a place to watch what it asks for, so the plugin can be tested without
// Cloudy or the network.
const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

let loaded = 0;

function makeResponse(answer) {
  if (answer && answer.__response) {
    const status = answer.__response.status === undefined ? 200 : answer.__response.status;
    const raw = answer.__response.body;
    const body = typeof raw === "string" ? raw : raw === undefined ? "" : JSON.stringify(raw);
    const cookies = Array.isArray(answer.__response.cookies) ? answer.__response.cookies : [];
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => body,
      json: async () => JSON.parse(body),
      headers: {
        getSetCookie: () => cookies,
        get: (name) => (String(name).toLowerCase() === "set-cookie" ? cookies.join(", ") : ""),
      },
    };
  }
  const body = JSON.stringify(answer === undefined ? {} : answer);
  return {
    ok: true,
    status: 200,
    text: async () => body,
    json: async () => JSON.parse(body),
    headers: { getSetCookie: () => [], get: () => "" },
  };
}

export async function loadPlugin({ storage = {}, settings = {}, handler, secrets = false, spawn } = {}) {
  const state = new Map(Object.entries(clone(storage)));
  const secretState = new Map();
  const calls = [];
  const prompts = [];
  const events = [];

  const keyring = {
    get: (key) => secretState.get(key),
    set: (key, value) => secretState.set(key, value),
    remove: (key) => secretState.delete(key),
  };

  globalThis.host = {
    platform: "win32",
    arch: "x64",
    dir: "/plugin",
    dataDir: "/data",
    storage: {
      get: (key) => clone(state.get(key)),
      set: (key, value) => state.set(key, clone(value)),
      remove: (key) => state.delete(key),
    },
    ...(secrets ? { secrets: keyring } : {}),
    ...(spawn ? { spawn } : {}),
    setting: (key) => settings[key] || "",
    language: () => "zh-CN",
    t: (value) => value,
    signInPrompt: (prompt) => prompts.push(prompt),
    openURL: () => {},
    emit: (topic, data) => events.push({ topic, data }),
  };

  globalThis.fetch = (address, init = {}) => new Promise((resolve, reject) => {
    const url = new URL(String(address));
    const call = {
      url,
      method: (init.method || "GET").toUpperCase(),
      headers: init.headers || {},
      body: init.body,
      signal: init.signal,
    };
    calls.push(call);
    const signal = init.signal;
    if (signal && signal.aborted) {
      reject(new Error("aborted"));
      return;
    }
    let settled = false;
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      if (signal && typeof signal.removeEventListener === "function") signal.removeEventListener("abort", onAbort);
      fn();
    };
    const onAbort = () => finish(() => reject(new Error("aborted")));
    if (signal && typeof signal.addEventListener === "function") signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve()
      .then(() => handler(url, init, call))
      .then((answer) => finish(() => resolve(makeResponse(answer))), (error) => finish(() => reject(error)));
  });

  loaded += 1;
  const mod = await import(`../index.js?test=${loaded}`);
  return { mod, calls, prompts, events, storage: state, secrets: secretState, settings };
}

export const img = (uri = "tos-cn-v-2774c002/test", prefix = "tplv-b829550vbb") => ({
  uri,
  urls: ["https://p3-luna.douyinpic.com/img/", "https://p6-luna.douyinpic.com/img/"],
  template_prefix: prefix,
});

export function carTrack(over = {}) {
  const base = { id: "1001", name: "起风了", duration_ms: 313339, ...(over.base || {}) };
  return {
    entity: {
      track: {
        base_info: base,
        related_info: over.related || {
          album_link: { id: "2001", name: "起风了", release_date: 1546300800 },
          artist_links: [{ id: "3001", name: "买辣椒也用券", url_avatar: img("avatar-1") }],
        },
        display_info: over.display || { cover_url: img("cover-1") },
      },
    },
  };
}

export function carEnvelope(groupId, items, over = {}) {
  return {
    err_no: 0,
    status_info: { status_msg: "" },
    data: {
      result_groups: [
        {
          id: groupId,
          has_more: over.has_more === undefined ? false : over.has_more,
          next_cursor: over.next_cursor === undefined ? "" : over.next_cursor,
          data: items,
        },
      ],
    },
  };
}

export function lunaTrack(id, over = {}) {
  return {
    id: String(id),
    name: over.name || "晴天（杰伦）",
    duration: over.duration === undefined ? 172920 : over.duration,
    album: {
      id: over.albumId || "2002",
      name: over.album || "晴天（杰伦）",
      release_date: 1795478402,
      url_cover: img(over.cover || "cover-2"),
    },
    artists: over.artists || [{ id: "3101", name: "哇欣", url_avatar: img("avatar-2") }],
    label_info: over.label_info || { only_vip_playable: false },
    stats: { count_collected: 10 },
    ...over,
  };
}

export function trackV2(id, over = {}) {
  const duration = over.duration === undefined ? 172920 : over.duration;
  const streams = over.streams || [
    { quality: "medium", bitrate: 65471, size: 1415177, url: "https://v95-sz-luna.douyinvod.com/a/main-medium.m4a?a=1", backup: "https://v11-luna.douyinvod.com/a/back-medium.m4a" },
    { quality: "higher", bitrate: 129466, size: 2798443, url: "https://v95-sz-luna.douyinvod.com/a/main-higher.m4a?a=1", backup: "https://v11-luna.douyinvod.com/a/back-higher.m4a" },
    { quality: "highest", bitrate: 257519, size: 5566310, url: "https://v95-sz-luna.douyinvod.com/a/main-highest.m4a?a=1", backup: "https://v11-luna.douyinvod.com/a/back-highest.m4a" },
  ];
  const videoDuration = over.videoDuration === undefined ? duration / 1000 : over.videoDuration;
  const videoModel = {
    video_id: "v_video_1",
    video_duration: videoDuration,
    video_list: streams.map((s) => ({
      main_url: s.url,
      backup_url: s.backup,
      video_meta: {
        quality: s.quality,
        vtype: s.vtype || "m4a",
        bitrate: s.bitrate,
        real_bitrate: s.bitrate,
        size: s.size,
        codec_type: s.codec || "aac",
        audio_sample_rate: "44100",
      },
    })),
  };
  return {
    status_info: { now: 1 },
    track: lunaTrack(id, over.track || {}),
    track_player: {
      expire_at: 1798120266,
      media_id: "media_1",
      video_model: JSON.stringify(videoModel),
    },
    lyric: over.lyric === undefined ? {
      content: "[1000,3000]<0,500,0>雨<500,500,0>下<1000,500,0>了<1500,500,0>一<2000,500,0>整<2500,500,0>夜\n[5000,2000]纯音乐，请欣赏",
      translations: { cn: "[00:01.00]雨下了一整夜\n[00:05.00]纯音乐，请欣赏" },
    } : over.lyric,
    expire_at: 1798120266,
  };
}

export function pageOf(playlist, tracks, over = {}) {
  return {
    status_info: { now: 1 },
    playlist,
    media_resources: tracks.map((t) => ({ id: t.id, type: "track", entity: { track_wrapper: { track: t } } })),
    has_more: !!over.has_more,
    next_cursor: over.next_cursor === undefined ? "" : over.next_cursor,
    session_id: "session-1",
  };
}
