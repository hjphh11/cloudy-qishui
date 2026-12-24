// 汽水音乐 (Soda Music / Qishui) for Cloudy, and for MyGo Music.
//
// 汽水音乐没有公开的网页 API，但它的匿名接口并不需要 Folia 那套原生签名组件
// （bdms.node / metasecml.dll）：车机开放接口用于搜索，`/luna/h5/track_v2` 在
// `device_platform=web` 下直接给出曲目详情、KRC 逐字歌词和**未加密**的 M4A
// 音频地址，`/luna/artists|albums|playlist|discover|feed` 匿名可读。因此这里
// 不启动任何辅助进程，也不需要本地解密代理。
//
// 未登录时 VIP 曲目只拿到 30/60 秒试听片段（标记 preview）；登录账号的权益
// 由汽水按 Cookie 判定。登录使用抖音 App 扫码，扫码接口同样不需要签名。

const API = "https://api.qishui.com";
const CAR_SEARCH = "https://open.douyin.com/api/luna/v1/platform/search/";
const UA_WEB = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";
const UA_APP = "com.luna.music/100221030 (Linux; U; Android 15; zh_CN_#Hans; AOSP on Intel Platform; Build/SQ1A.220205.002;tt-ok/3.12.13.19)";
const UA_PC = "LunaPC/3.7.0(official)";
const UA_CAR = "com.luna.music.car/1.1.33";

const REQUEST_TIMEOUT = 12000;
const CALL_BUDGET = 25000;
const SESSION_KEY = "session";
const DEVICE_KEY = "device";
const PORTRAIT_KEY = "portrait";
const LAST_AUTH_KEY = "lastAuth";
const PLUGIN_VERSION = "1.0.2";
const SEARCH_PAGE = 20;
const PLAYLIST_PAGE = 100;
const PLAYLIST_MAX_PAGES = 12;
const LIKED_MAX_PAGES = 10;
const LIKED_PAGE = 200;
const DETAIL_TTL = 180000;
const DISCOVER_TTL = 300000;

// 音质：汽水 h5 接口匿名最多给 highest（约 256 kbps AAC），没有无损档。
const TIER_BY_QUALITY = { standard: "medium", high: "higher", highest: "highest", lossless: "highest", medium: "medium", higher: "higher" };
const QUALITY_BY_TIER = { medium: "standard", higher: "high", highest: "highest" };
const TIER_RANK = { medium: 1, higher: 2, highest: 3 };

function fail(code, message) {
  const error = new Error(message || code);
  error.code = code;
  return error;
}

function text(value) {
  return value === undefined || value === null ? "" : String(value);
}

// --- random / device ---------------------------------------------------------

function randomBytes(n) {
  const out = [];
  if (typeof crypto !== "undefined" && crypto && typeof crypto.getRandomValues === "function") {
    try {
      const buf = new Uint8Array(n);
      crypto.getRandomValues(buf);
      for (let i = 0; i < n; i += 1) out.push(buf[i]);
      return out;
    } catch (ignored) {
      // fall through to Math.random
    }
  }
  for (let i = 0; i < n; i += 1) out.push(Math.floor(Math.random() * 256));
  return out;
}

function randomDigits(length, firstMax) {
  let value = String(Math.floor(Math.random() * (firstMax || 9)) + 1);
  while (value.length < length) value += String(Math.floor(Math.random() * 10));
  return value;
}

function randomHex(length) {
  const bytes = randomBytes(Math.ceil(length / 2));
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
  return out.slice(0, length);
}

function uuid() {
  const hex = randomHex(32);
  const variant = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16);
  return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-4" + hex.slice(13, 16) + "-" + variant + hex.slice(18, 20) + "-" + hex.slice(20, 32);
}

function deviceIds() {
  let saved = null;
  try {
    saved = host.storage.get(DEVICE_KEY);
  } catch (ignored) {
    saved = null;
  }
  if (!saved || typeof saved !== "object" || !saved.did) {
    saved = { did: randomDigits(16, 8), iid: randomDigits(15, 8) };
    try {
      host.storage.set(DEVICE_KEY, saved);
    } catch (ignored) {
      // A device id that is not kept still works for this run.
    }
  }
  return saved;
}

// 官方桌面客户端的设备注册：拿到服务端签发的 device_id / install_id / cdid，
// 比随机数字更容易通过登录风控；失败时继续用本地随机身份。
async function registerDevice(signal) {
  const current = deviceIds();
  if (current.registered) return current;
  try {
    const cdid = uuid();
    const payload = {
      header: {
        device_id: "", install_id: "", os: "Windows", device_platform: "PC", sdk_version: "1.0", sdk_version_code: 1,
        aid: 386088, mc: "00:00:00:00:00:00", channel: "official", package: "com.soda.music",
        language: "zh-CN", app_version: "3.7.0", os_version: "Windows 10: 10.0", device_model: "no detected",
        time_zone: "Asia/Shanghai", tz_name: "Asia/Shanghai", tz_offset: 0, resolution: "no detected",
        app_region: "cn", app_language: "zh-CN", display_name: "汽水音乐", pc_uuid: cdid, pc_serial: "",
      },
      gen_time: Date.now(),
      magic_tag: "ss_app_log",
    };
    const query = {
      aid: "386088", channel: "official", os: "Windows", os_version: "Windows 10: 10.0",
      device_platform: "PC", app_version: "3.7.0",
    };
    const res = await httpJson(API + "/service/2/desktop/device_register/?" + toQuery(query), {
      method: "POST",
      headers: { "user-agent": UA_PC, "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal,
      timeout: 12000,
    });
    const json = res.json || {};
    if (json.device_id_str) {
      const next = {
        did: text(json.device_id_str),
        iid: text(json.install_id_str || current.iid || randomDigits(15, 8)),
        cdid,
        deviceToken: text(json.device_token),
        ssid: text(json.ssid),
        registered: true,
      };
      try {
        host.storage.set(DEVICE_KEY, next);
      } catch (ignored) {}
      return next;
    }
  } catch (error) {
    if (signal && signal.aborted) throw fail("canceled", "已取消登录");
  }
  return current;
}

function verifyPortraitId() {
  let value = "";
  try {
    value = text(host.storage.get(PORTRAIT_KEY));
  } catch (ignored) {
    value = "";
  }
  if (!value) {
    value = uuid() + ".login";
    try {
      host.storage.set(PORTRAIT_KEY, value);
    } catch (ignored) {}
  }
  return value;
}

function passportTraceHeaders(portrait, body) {
  const headers = {};
  if (portrait) headers["x-tt-passport-verify-portrait"] = portrait;
  headers["x-tt-passport-trace-id"] = randomHex(8);
  headers["x-tt-trace-id"] = "00-" + randomHex(16) + "-" + randomHex(8) + "-01";
  if (body && host.crypto && typeof host.crypto.md5 === "function") {
    try {
      headers["x-ss-stub"] = text(host.crypto.md5(body)).toUpperCase();
    } catch (ignored) {}
  }
  return headers;
}

function mergeVerifyDecision(envelope) {
  const out = {};
  const env = envelope && typeof envelope === "object" ? envelope : {};
  for (const key of Object.keys(env)) {
    if (key !== "data") out[key] = env[key];
  }
  const data = env.data && typeof env.data === "object" ? env.data : {};
  for (const key of Object.keys(data)) out[key] = data[key];
  delete out.data;
  return out;
}

function normalizeVerifyParams(value) {
  let source = value;
  if (!source) return {};
  if (typeof source === "string") {
    try {
      source = JSON.parse(source);
    } catch (ignored) {
      const out = {};
      for (const pair of source.split("&")) {
        const index = pair.indexOf("=");
        if (index <= 0) continue;
        const key = decodeURIComponent(pair.slice(0, index).replace(/\+/g, " "));
        out[key] = decodeURIComponent(pair.slice(index + 1).replace(/\+/g, " "));
      }
      return out;
    }
  }
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};
  const out = {};
  for (const key of Object.keys(source)) {
    const item = source[key];
    if (item === undefined || item === null) continue;
    out[key] = typeof item === "object" ? JSON.stringify(item) : String(item);
  }
  return out;
}

async function runVerifyHelper(decision, generalParams, signal) {
  const platform = text(host.platform).toLowerCase();
  if (platform && platform !== "windows" && platform !== "win32") {
    throw fail("unavailable", "该账号需要在 Windows 上完成汽水音乐安全验证，请稍后重试");
  }
  if (typeof host.spawn !== "function") {
    throw fail("unavailable", "当前 Cloudy 不支持启动安全验证辅助程序，请升级 Cloudy 后重试");
  }
  let program;
  try {
    program = host.spawn("bin/qishui-verify.exe", []);
  } catch (error) {
    throw fail("unavailable", "无法启动汽水安全验证辅助程序（" + text(error && error.message) + "）。请在权限提示里允许运行 bin/qishui-verify.exe 后重试");
  }
  try {
    program.write(JSON.stringify({ decision, generalParams, noOpen: false }));
    if (typeof program.closeStdin === "function") program.closeStdin();
  } catch (error) {
    try { program.kill(); } catch (ignored) {}
    throw fail("unavailable", "无法把验证信息传给辅助程序");
  }
  const onAbort = () => {
    try { program.kill(); } catch (ignored) {}
  };
  if (signal && typeof signal.addEventListener === "function") signal.addEventListener("abort", onAbort);
  let line = "";
  try {
    for (let i = 0; i < 8; i += 1) {
      const next = typeof program.readLine === "function" ? await program.readLine() : null;
      if (next === null || next === undefined) break;
      const value = text(next).trim();
      if (!value) continue;
      if (value.charAt(0) === "{") { line = value; break; }
    }
  } catch (error) {
    if (signal && signal.aborted) throw fail("canceled", "已取消登录");
  } finally {
    if (signal && typeof signal.removeEventListener === "function") signal.removeEventListener("abort", onAbort);
  }
  if (signal && signal.aborted) throw fail("canceled", "已取消登录");
  if (!line) {
    let detail = "";
    try {
      if (typeof program.errorOutput === "function") detail = text(program.errorOutput()).trim();
    } catch (ignored) {}
    throw new Error("汽水音乐安全验证未完成" + (detail ? "（" + detail.slice(-160) + "）" : "，请重新登录后再试"));
  }
  try {
    const parsed = JSON.parse(line);
    return parsed && typeof parsed === "object" ? parsed : { status: false, message: text(parsed) };
  } catch (error) {
    return { status: false, message: "验证程序返回了无法解析的结果" };
  }
}

// --- session -----------------------------------------------------------------

function keychain() {
  try {
    return host.secrets && typeof host.secrets.get === "function" && typeof host.secrets.set === "function" ? host.secrets : null;
  } catch (ignored) {
    return null;
  }
}

function currentSession() {
  const ring = keychain();
  if (ring) {
    let value = "";
    try {
      value = ring.get(SESSION_KEY) || "";
    } catch (ignored) {
      value = "";
    }
    if (value) return String(value);
    let legacy = "";
    try {
      legacy = host.storage.get(SESSION_KEY) || "";
    } catch (ignored) {
      legacy = "";
    }
    if (legacy) {
      try {
        ring.set(SESSION_KEY, String(legacy));
        host.storage.remove(SESSION_KEY);
      } catch (ignored) {
        // keep using it from storage
      }
      return String(legacy);
    }
    return "";
  }
  try {
    return String(host.storage.get(SESSION_KEY) || "");
  } catch (ignored) {
    return "";
  }
}

function saveSession(cookie) {
  const value = String(cookie || "");
  const ring = keychain();
  if (value) {
    if (ring) {
      ring.set(SESSION_KEY, value);
      try {
        host.storage.remove(SESSION_KEY);
      } catch (ignored) {}
    } else {
      host.storage.set(SESSION_KEY, value);
    }
  } else {
    clearSession();
  }
}

function clearSession() {
  const ring = keychain();
  if (ring) {
    try {
      ring.remove(SESSION_KEY);
    } catch (ignored) {}
  }
  try {
    host.storage.remove(SESSION_KEY);
  } catch (ignored) {}
}

function noteAuth(result, message, extra) {
  const entry = { at: Date.now(), result: String(result || ""), message: text(message).slice(0, 160) };
  if (extra && typeof extra === "object") {
    if (extra.stage) entry.stage = text(extra.stage).slice(0, 24);
    if (extra.code !== undefined && extra.code !== null && extra.code !== "") entry.code = text(extra.code).slice(0, 24);
  }
  try {
    host.storage.set(LAST_AUTH_KEY, entry);
  } catch (ignored) {}
}

function lastAuth() {
  try {
    const value = host.storage.get(LAST_AUTH_KEY);
    return value && typeof value === "object" ? value : null;
  } catch (ignored) {
    return null;
  }
}

function notifyAccountChanged() {
  try {
    if (typeof host.emit === "function") host.emit("accountChanged", null);
  } catch (ignored) {}
}

function clearCaches() {
  detailCache.clear();
  discoverCache = null;
  myPlaylistsCache = null;
  likedIdsCache = null;
}

// --- http --------------------------------------------------------------------

function abortGate(signal, waitMs) {
  const controller = new AbortController();
  let timer = null;
  const onAbort = () => {
    try {
      controller.abort();
    } catch (ignored) {}
  };
  if (signal) {
    if (signal.aborted) onAbort();
    else if (typeof signal.addEventListener === "function") signal.addEventListener("abort", onAbort);
  }
  if (waitMs > 0) {
    timer = setTimeout(() => {
      try {
        controller.abort();
      } catch (ignored) {}
    }, waitMs);
  }
  return {
    signal: controller.signal,
    done() {
      if (timer) clearTimeout(timer);
      timer = null;
      if (signal && typeof signal.removeEventListener === "function") signal.removeEventListener("abort", onAbort);
    },
  };
}

function toQuery(params) {
  const parts = [];
  const source = params || {};
  for (const key of Object.keys(source)) {
    const value = source[key];
    if (value === undefined || value === null) continue;
    parts.push(encodeURIComponent(key) + "=" + encodeURIComponent(String(value)));
  }
  return parts.join("&");
}

function readSetCookies(response) {
  try {
    const headers = response && response.headers;
    if (!headers) return [];
    if (typeof headers.getSetCookie === "function") {
      const list = headers.getSetCookie();
      return Array.isArray(list) ? list : [];
    }
    const raw = typeof headers.get === "function" ? headers.get("set-cookie") || "" : "";
    if (!raw) return [];
    return String(raw).split(/,(?=\s*[A-Za-z0-9_\-]+=)/).map((item) => item.trim()).filter(Boolean);
  } catch (ignored) {
    return [];
  }
}

async function httpJson(url, options) {
  const opts = options || {};
  const gate = abortGate(opts.signal, opts.timeout || REQUEST_TIMEOUT);
  let response;
  try {
    const init = {
      method: opts.method || "GET",
      headers: opts.headers || {},
      signal: gate.signal,
    };
    if (opts.body !== undefined && opts.body !== null) {
      init.body = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
    }
    response = await fetch(url, init);
  } catch (error) {
    gate.done();
    if (opts.signal && opts.signal.aborted) throw fail("canceled", "已取消");
    if (gate.signal.aborted) throw new Error("请求汽水音乐超时，请检查网络后重试");
    throw new Error("无法连接汽水音乐，请检查网络后重试");
  }
  try {
    let raw = "";
    try {
      raw = await response.text();
    } catch (error) {
      if (opts.signal && opts.signal.aborted) throw fail("canceled", "已取消");
      throw new Error("读取汽水音乐响应失败");
    }
    const cookies = readSetCookies(response);
    const status = Number(response.status) || 0;
    if (status >= 400) throw fail("http", "汽水音乐返回了错误（HTTP " + status + "）");
    let json = null;
    if (raw) {
      try {
        json = JSON.parse(raw);
      } catch (error) {
        throw fail("invalid", "汽水音乐返回了无法解析的数据");
      }
    }
    return { json, text: raw, status, cookies };
  } finally {
    gate.done();
  }
}

function pcQuery(extra) {
  const ids = deviceIds();
  const base = {
    aid: "386088",
    app_name: "luna_pc",
    region: "cn",
    geo_region: "cn",
    os_region: "cn",
    sim_region: "",
    device_id: ids.did,
    cdid: "",
    iid: ids.iid,
    version_name: "3.7.0",
    version_code: "3.7.0",
    channel: "official",
    build_mode: "master",
    network_carrier: "",
    ac: "wifi",
    tz_name: "Asia/Shanghai",
    resolution: "",
    device_platform: "windows",
    device_type: "Windows",
    os_version: "Windows 10 Pro",
    fp: ids.did,
  };
  return Object.assign(base, extra || {});
}

function appHeaders(cookie) {
  const headers = {
    "User-Agent": UA_APP,
    "X-SS-App-Version": "22.1.0",
    "X-SS-App-Version-Code": "100221030",
    "x-luna-api-version": "2023-01-04",
    "x-luna-is-background-req": "0",
    "x-luna-personal-recommend-status": "1",
    "x-luna-base-mode": "0",
    "x-luna-teen-mode": "0",
    "x-webcast-sdk-version": "4370",
    "x-luna-is-login": cookie ? "1" : "0",
    "X-Luna-Is-Android-Pad": "0",
    "x-vc-bdturing-sdk-version": "4.0.5.cn",
    "sdk-version": "2",
    "passport-sdk-settings": "device_transfer_s_0,device_transfer_ab_0",
    "passport-sdk-version": "60651",
    "Content-Type": "application/json; charset=utf-8",
  };
  if (cookie) headers.Cookie = cookie;
  return headers;
}

function handleApiCode(json, requestSession) {
  if (!json || typeof json !== "object" || json.status_code === undefined) return;
  const code = Number(json.status_code);
  if (!Number.isFinite(code) || code === 0) return;
  const info = json.status_info || json.data || {};
  const message = text(info.status_msg || json.message || json.status_msg);
  if (code === 1000016) {
    // 只清掉这次请求所用的那一份会话，避免并发请求误清刚登录的新会话。
    const stored = currentSession();
    if (requestSession && stored && stored === requestSession) {
      clearSession();
      clearCaches();
      noteAuth("expired", message || "登录已失效，请重新登录");
      notifyAccountChanged();
    }
    throw fail("signIn", message || "汽水音乐登录已失效，请重新登录");
  }
  throw fail("refused", message || "汽水音乐拒绝了请求（" + code + "）");
}

async function appRequest(path, options) {
  const opts = options || {};
  const session = opts.cookie !== undefined ? opts.cookie : currentSession();
  const url = API + path + (opts.query ? "?" + toQuery(opts.query) : "");
  const res = await httpJson(url, {
    method: opts.method || "GET",
    headers: appHeaders(session),
    body: opts.body,
    signal: opts.signal,
    timeout: opts.timeout || REQUEST_TIMEOUT,
  });
  const json = res.json;
  if (json && typeof json === "object" && json.status_code !== undefined) handleApiCode(json, session);
  if (!json && !opts.allowEmpty) throw fail("invalid", "汽水音乐返回了空响应");
  return json;
}

async function pcRequest(path, options) {
  const opts = options || {};
  const session = opts.cookie !== undefined ? opts.cookie : currentSession();
  const url = API + path + "?" + toQuery(pcQuery(opts.query));
  const headers = { "User-Agent": UA_PC, "Content-Type": "application/json; charset=utf-8" };
  if (session) headers.Cookie = session;
  const res = await httpJson(url, {
    method: opts.method || "GET",
    headers,
    body: opts.body,
    signal: opts.signal,
    timeout: opts.timeout || REQUEST_TIMEOUT,
  });
  const json = res.json;
  if (json && typeof json === "object" && json.status_code !== undefined) handleApiCode(json, session);
  if (!json && !opts.allowEmpty) throw fail("invalid", "汽水音乐返回了空响应");
  return json;
}

// --- car search (no signature) ----------------------------------------------

function carQuery() {
  return {
    aid: "765213",
    app_id: "765213",
    app_name: "luna_music_car",
    version_code: "101035",
    version_name: "1.1.35",
    channel: "byd",
    sdk_aid: "753999",
    caller_name: "luna_open_sdk",
    luna_sdk_version_code: "101033",
    sdk_version_name: "1.1.33",
    sdk_channel: "byd",
    device_platform: "android",
    _timestamp: Math.floor(Date.now() / 1000),
    _nonce: Math.floor(Math.random() * 65535),
  };
}

async function carSearch(kind, query, cursor, signal, extra) {
  const q = text(query).trim();
  if (!q) throw fail("unavailable", "请输入搜索关键词");
  const isSuggest = kind === "suggest";
  const path = CAR_SEARCH + (isSuggest ? "sug/?" : "?") + toQuery(carQuery());
  let body;
  if (isSuggest) {
    body = { common_params: { user_id: "" }, q, sug_scene: "main", sug_search_id: uuid() };
  } else {
    body = {
      common_params: { user_id: "" },
      q,
      search_type: kind === "mixed" ? "all" : kind,
      cursor: String(cursor === undefined || cursor === null ? "0" : cursor),
      search_method: "input",
      search_id: uuid(),
      from_search_id: "",
      search_scene: "main",
      scene_name: "search",
    };
  }
  if (extra && typeof extra === "object") Object.assign(body, extra);
  const res = await httpJson(path, {
    method: "POST",
    headers: { "User-Agent": UA_CAR, "x-luna-teen-mode": "0", "x-luna-is-background-req": "0", "x-luna-background-type": "0", "Content-Type": "application/json" },
    body,
    signal,
    timeout: 15000,
  });
  const json = res.json;
  if (!json || typeof json !== "object") throw fail("invalid", "汽水音乐搜索返回了无法解析的数据");
  const code = json.err_no !== undefined ? Number(json.err_no) : 0;
  if (code !== 0) {
    const msg = text(json.status_info && json.status_info.status_msg) || text(json.message) || "汽水音乐搜索暂时不可用";
    throw fail("refused", msg);
  }
  return json.data || {};
}

// --- images / dates / ids ----------------------------------------------------

function imageUrl(img) {
  if (!img) return "";
  if (typeof img === "string") return /^https?:\/\//i.test(img) ? img : "";
  if (typeof img !== "object") return "";
  if (typeof img.url === "string" && img.url) return img.url;
  if (Array.isArray(img.url_list) && img.url_list.length) return text(img.url_list[0]);
  const base = Array.isArray(img.urls) && img.urls.length ? text(img.urls[0]) : "";
  if (img.uri) {
    if (/^https?:\/\//i.test(text(img.uri))) return text(img.uri);
    if (base && img.template_prefix) return base + text(img.uri) + "~" + text(img.template_prefix) + "-crop-center:400:400.jpg";
  }
  // 没有模板前缀时 urls[0] 通常已经是完整地址（例如抖音头像），直接使用。
  if (base) return base;
  return "";
}

function dateString(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n <= 0) return "";
  try {
    // release_date 多为北京时间零点，按 UTC+8 取日期避免早一天。
    return new Date(n * 1000 + 8 * 3600 * 1000).toISOString().slice(0, 10);
  } catch (ignored) {
    return "";
  }
}

function digits(value, code, message) {
  const raw = text(value).trim();
  if (!/^\d+$/.test(raw) || Number(raw) <= 0) throw fail(code || "unavailable", message || "无效的汽水音乐 ID");
  return raw;
}

// --- mapping -----------------------------------------------------------------

function artistFrom(raw) {
  const wire = raw && typeof raw === "object" ? raw : {};
  const user = wire.user && typeof wire.user === "object" ? wire.user : {};
  const id = text(wire.id !== undefined ? wire.id : wire.artist_id !== undefined ? wire.artist_id : user.id);
  const name = text(wire.name || wire.simple_display_name || wire.full_display_name || wire.nickname || user.nickname);
  const out = { id, name };
  const avatar = imageUrl(wire.url_avatar || wire.avatar || wire.medium_avatar_url || wire.larger_avatar_url || wire.thumb_avatar_url || wire.avatar_url || null);
  if (avatar) out.imageUrl = avatar;
  if (Array.isArray(wire.alias) && wire.alias.length) out.alias = wire.alias.map((a) => text(a)).filter(Boolean);
  if (wire.name_translation) out.trans = text(wire.name_translation);
  const intro = wire.intro || (wire.artist_profile && (wire.artist_profile.intro || wire.artist_profile.desc)) || "";
  if (text(intro).trim()) out.brief = text(intro).trim();
  if (Number(wire.count_tracks) > 0) out.trackCount = Number(wire.count_tracks);
  if (Number(wire.count_albums) > 0) out.albumCount = Number(wire.count_albums);
  return out;
}

function albumFrom(raw, fallbackArtists) {
  const wire = raw && typeof raw === "object" ? raw : {};
  const out = {
    id: text(wire.id !== undefined ? wire.id : wire.album_id),
    name: text(wire.name || wire.title),
    imageUrl: imageUrl(wire.url_cover || wire.cover || wire.pic || wire.cover_url || null),
    artists: [],
  };
  if (Array.isArray(wire.artists) && wire.artists.length) {
    out.artists = wire.artists.map(artistFrom).filter((a) => a.id || a.name);
  } else if (Array.isArray(fallbackArtists)) {
    out.artists = fallbackArtists;
  }
  const released = dateString(wire.release_date);
  if (released) out.released = released;
  if (Number(wire.count_tracks) > 0) out.trackCount = Number(wire.count_tracks);
  if (wire.desc || wire.description) out.description = text(wire.desc || wire.description);
  return out;
}

function playlistFrom(raw, flags) {
  const wire = raw && typeof raw === "object" ? raw : {};
  const base = wire.base_info && typeof wire.base_info === "object" ? wire.base_info : wire;
  const display = wire.display_info && typeof wire.display_info === "object" ? wire.display_info : {};
  const owner = wire.owner && typeof wire.owner === "object" ? wire.owner : (wire.creator && typeof wire.creator === "object" ? wire.creator : {});
  const resource = wire.resource_cnt && typeof wire.resource_cnt === "object" ? wire.resource_cnt : {};
  const out = {
    id: text(base.id !== undefined ? base.id : wire.id),
    name: text(base.title || base.name || wire.title || wire.name),
    imageUrl: imageUrl(display.url_cover || wire.url_cover || wire.cover || wire.pic || null),
    description: text(base.desc !== undefined ? base.desc : (wire.desc !== undefined ? wire.desc : wire.description)),
    owner: text(owner.nickname || owner.name || wire.owner_name || wire.creator_name),
    trackCount: Number(resource.track_cnt !== undefined ? resource.track_cnt : (wire.count_tracks !== undefined ? wire.count_tracks : base.count_tracks)) || 0,
  };
  if (flags && typeof flags === "object") {
    if (flags.mine) out.mine = true;
    if (flags.saved) out.saved = true;
    if (flags.fixed) out.fixed = true;
  }
  return out;
}

function trackFrom(raw) {
  if (!raw || typeof raw !== "object") return null;
  const wire = raw.track_wrapper && raw.track_wrapper.track ? raw.track_wrapper.track : raw;
  const id = text(wire.id !== undefined ? wire.id : wire.track_id);
  if (!id) return null;
  const albumWire = wire.album && typeof wire.album === "object" ? wire.album : {};
  const album = albumFrom(albumWire);
  const artists = [];
  if (Array.isArray(wire.artists)) {
    for (const a of wire.artists) {
      const item = artistFrom(a);
      if (item.id || item.name) artists.push(item);
    }
  }
  const out = {
    id,
    name: text(wire.name || wire.title),
    artists,
    album,
    duration: Math.max(0, Number(wire.duration !== undefined ? wire.duration : wire.duration_ms) || 0),
    url: "https://www.qishui.com/share/track?track_id=" + id,
    thread: "track:" + id,
  };
  const label = wire.label_info && typeof wire.label_info === "object" ? wire.label_info : {};
  if (label.only_vip_playable === true) {
    const badges = ["vip"];
    if (!currentSession()) badges.push("preview");
    out.badges = badges;
  }
  return out;
}

function trackFromCar(rawTrack) {
  if (!rawTrack || typeof rawTrack !== "object") return null;
  const base = rawTrack.base_info && typeof rawTrack.base_info === "object" ? rawTrack.base_info : {};
  const rel = rawTrack.related_info && typeof rawTrack.related_info === "object" ? rawTrack.related_info : {};
  const display = rawTrack.display_info && typeof rawTrack.display_info === "object" ? rawTrack.display_info : {};
  const id = text(base.id);
  if (!id) return null;
  const artists = [];
  if (Array.isArray(rel.artist_links)) {
    for (const a of rel.artist_links) {
      if (!a || typeof a !== "object") continue;
      const artist = { id: text(a.id), name: text(a.name || a.simple_display_name) };
      const img = imageUrl(a.url_avatar || a.avatar || null);
      if (img) artist.imageUrl = img;
      if (artist.id || artist.name) artists.push(artist);
    }
  }
  const albumLink = rel.album_link && typeof rel.album_link === "object" ? rel.album_link : {};
  const album = {
    id: text(albumLink.id),
    name: text(albumLink.name),
    imageUrl: imageUrl(display.cover_url || albumLink.url_cover || null),
    artists: [],
  };
  const released = dateString(albumLink.release_date);
  if (released) album.released = released;
  return {
    id,
    name: text(base.name),
    artists,
    album,
    duration: Math.max(0, Number(base.duration_ms) || 0),
    url: "https://www.qishui.com/share/track?track_id=" + id,
    thread: "track:" + id,
  };
}

function commentFrom(raw) {
  if (!raw || typeof raw !== "object") return null;
  const user = raw.user && typeof raw.user === "object" ? raw.user : {};
  const id = text(raw.id !== undefined ? raw.id : raw.comment_id);
  if (!id && !raw.content) return null;
  const out = {
    id: id || ("c-" + randomHex(8)),
    author: text(user.nickname || raw.nickname || ""),
    text: text(raw.content !== undefined ? raw.content : raw.text),
    time: Number(raw.time_created || raw.create_time || 0) * 1000,
    likes: Number(raw.count_digged !== undefined ? raw.count_digged : raw.like_count) || 0,
    liked: false,
  };
  const avatar = imageUrl(user.medium_avatar_url || user.avatar_url || user.avatar_thumb || user.avatar || null);
  if (avatar) out.avatarUrl = avatar;
  if (user.id || raw.user_id) out.authorId = text(user.id !== undefined ? user.id : raw.user_id);
  return out;
}

function compactList(list) {
  const out = [];
  const seen = new Set();
  for (const item of list) {
    if (!item || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

// --- song detail (h5 track_v2) ----------------------------------------------

let detailCache = new Map();

function rememberDetail(key, value) {
  detailCache.set(key, { at: Date.now(), value });
  if (detailCache.size > 60) {
    let oldestKey = "";
    let oldestAt = Infinity;
    for (const [k, entry] of detailCache) {
      if (entry.at < oldestAt) {
        oldestAt = entry.at;
        oldestKey = k;
      }
    }
    if (oldestKey) detailCache.delete(oldestKey);
  }
}

function parseVideoModel(raw) {
  let vm = raw;
  if (typeof raw === "string") {
    try {
      vm = JSON.parse(raw);
    } catch (ignored) {
      vm = null;
    }
  }
  if (!vm || typeof vm !== "object" || !Array.isArray(vm.video_list)) return { id: "", durationMs: 0, list: [] };
  const clipMs = typeof vm.video_duration === "number" ? Math.round(vm.video_duration * 1000) : 0;
  const list = [];
  for (const item of vm.video_list) {
    if (!item || typeof item !== "object") continue;
    if (!item.main_url && !item.backup_url) continue;
    const meta = item.video_meta && typeof item.video_meta === "object" ? item.video_meta : {};
    list.push({
      tier: text(meta.quality || item.gear_des_key || "unknown"),
      url: text(item.main_url),
      backup: text(item.backup_url),
      bitrate: Number(meta.bitrate) || 0,
      realBitrate: Number(meta.real_bitrate) || 0,
      size: Number(meta.size) || 0,
      codec: text(meta.codec_type),
      container: text(meta.vtype),
      durationMs: clipMs,
    });
  }
  return { id: text(vm.video_id), durationMs: clipMs, list };
}

async function trackDetail(id, signal) {
  const trackId = digits(id, "unavailable", "无效的汽水音乐歌曲 ID");
  const session = currentSession();
  const key = trackId + "|" + (session ? "in" : "out");
  const hit = detailCache.get(key);
  if (hit && Date.now() - hit.at < DETAIL_TTL) return hit.value;
  const url = API + "/luna/h5/track_v2?" + toQuery({ track_id: trackId, device_platform: "web" });
  const headers = { "User-Agent": UA_WEB, "Accept": "application/json" };
  if (session) headers.Cookie = session;
  const res = await httpJson(url, { headers, signal, timeout: 15000 });
  const json = res.json;
  if (!json || typeof json !== "object") throw fail("unavailable", "汽水音乐没有返回这首歌的信息");
  if (json.status_code !== undefined && Number(json.status_code) !== 0) {
    const msg = text(json.status_info && json.status_info.status_msg);
    throw fail("unavailable", msg || "汽水音乐没有这首歌");
  }
  if (!json.track || !json.track.id) throw fail("unavailable", "汽水音乐没有这首歌");
  const value = {
    track: json.track,
    player: json.track_player && typeof json.track_player === "object" ? json.track_player : {},
    lyric: json.lyric && typeof json.lyric === "object" ? json.lyric : {},
    expireAt: Number(json.expire_at) || 0,
  };
  rememberDetail(key, value);
  return value;
}

// --- lyrics ------------------------------------------------------------------

function parseLrcMap(content) {
  const map = new Map();
  const lines = text(content).split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    const match = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]\s?(.*)$/.exec(line);
    if (!match) continue;
    const minutes = Number(match[1]) || 0;
    const seconds = Number(match[2]) || 0;
    let fraction = match[3] || "";
    while (fraction.length < 3) fraction += "0";
    const ms = minutes * 60000 + seconds * 1000 + (Number(fraction.slice(0, 3)) || 0);
    const body = text(match[4]);
    if (body) map.set(ms, body);
  }
  return map;
}

function translationFor(map, entries, start) {
  if (!map) return "";
  const exact = map.get(start);
  if (exact) return exact;
  if (!entries) return "";
  let best = "";
  let bestGap = 500;
  for (const entry of entries) {
    const gap = Math.abs(entry.at - start);
    if (gap <= bestGap) {
      bestGap = gap;
      best = entry.text;
    }
  }
  return best;
}

function parseKrc(content, translationLrc) {
  const translationMap = translationLrc ? parseLrcMap(translationLrc) : null;
  const entries = translationMap ? Array.from(translationMap.keys()).sort((a, b) => a - b).map((at) => ({ at, text: translationMap.get(at) })) : null;
  const lines = [];
  const rawLines = text(content).split(/\r?\n/);
  for (const rawLine of rawLines) {
    const line = rawLine.replace(/\r$/, "");
    if (!line.trim()) continue;
    const head = /^\[(\d+),(\d+)\]/.exec(line);
    if (!head) continue;
    const start = Number(head[1]) || 0;
    const duration = Number(head[2]) || 0;
    const rest = line.slice(head[0].length);
    const marks = [];
    const markRe = /<(\d+),(\d+)(?:,-?\d+)?>/g;
    let match;
    while ((match = markRe.exec(rest))) {
      marks.push({ at: match.index, end: match.index + match[0].length, offset: Number(match[1]) || 0, duration: Number(match[2]) || 0 });
    }
    let body = "";
    let words = null;
    if (!marks.length) {
      body = rest.trim();
      if (!body) continue;
    } else {
      words = [];
      for (let i = 0; i < marks.length; i += 1) {
        const mark = marks[i];
        const until = i + 1 < marks.length ? marks[i + 1].at : rest.length;
        const wordText = rest.slice(mark.end, until);
        if (!wordText) continue;
        words.push({ start: start + mark.offset, end: start + mark.offset + mark.duration, text: wordText });
        body += wordText;
      }
      if (!body) continue;
    }
    const out = { start, end: start + duration, text: body };
    if (words && words.length) out.words = words;
    const translated = translationFor(translationMap, entries, start);
    if (translated) out.translation = translated;
    lines.push(out);
  }
  return lines;
}

function lrcFromLines(lines) {
  const out = [];
  for (const line of lines) {
    const start = Math.max(0, Number(line.start) || 0);
    const minutes = Math.floor(start / 60000);
    const seconds = Math.floor((start % 60000) / 1000);
    const centis = Math.floor((start % 1000) / 10);
    const mm = minutes < 10 ? "0" + minutes : String(minutes);
    const ss = seconds < 10 ? "0" + seconds : String(seconds);
    const cc = centis < 10 ? "0" + centis : String(centis);
    out.push("[" + mm + ":" + ss + "." + cc + "]" + line.text);
  }
  return out.join("\n");
}

function translationLrcOf(lyric) {
  const translations = lyric && lyric.translations && typeof lyric.translations === "object" ? lyric.translations : null;
  if (!translations) return "";
  if (typeof translations.cn === "string" && translations.cn.trim()) return translations.cn;
  for (const key of Object.keys(translations)) {
    if (typeof translations[key] === "string" && translations[key].trim()) return translations[key];
  }
  return "";
}

// --- stream ------------------------------------------------------------------

function hostOf(url) {
  try {
    return new URL(String(url)).hostname.toLowerCase();
  } catch (ignored) {
    return "";
  }
}

function usableUrl(candidate, avoidSet) {
  if (!candidate || !candidate.url) return "";
  if (!avoidSet.has(hostOf(candidate.url))) return candidate.url;
  if (candidate.backup && !avoidSet.has(hostOf(candidate.backup))) return candidate.backup;
  return "";
}

async function streamFor(id, quality, avoid, signal) {
  const detail = await trackDetail(id, signal);
  const vm = parseVideoModel(detail.player.video_model);
  const streams = vm.list || [];
  if (!streams.length) throw fail("unavailable", "汽水音乐没有提供这首歌的播放地址");
  const avoidSet = new Set();
  if (Array.isArray(avoid)) {
    for (const item of avoid) {
      const host = text(item).trim().toLowerCase();
      if (host) avoidSet.add(host);
    }
  }
  const byTier = new Map();
  for (const stream of streams) {
    const tier = TIER_RANK[stream.tier] ? stream.tier : "medium";
    const existing = byTier.get(tier);
    if (!existing || (stream.realBitrate || stream.bitrate) > (existing.realBitrate || existing.bitrate)) byTier.set(tier, stream);
  }
  const wantTier = TIER_BY_QUALITY[String(quality || "high")] || "higher";
  const wantRank = TIER_RANK[wantTier] || 2;
  const lowers = Object.keys(TIER_RANK).filter((tier) => TIER_RANK[tier] < wantRank && byTier.has(tier)).sort((a, b) => TIER_RANK[b] - TIER_RANK[a]);
  const highers = Object.keys(TIER_RANK).filter((tier) => TIER_RANK[tier] > wantRank && byTier.has(tier)).sort((a, b) => TIER_RANK[a] - TIER_RANK[b]);
  const order = [wantTier].concat(lowers, highers);
  for (const tier of order) {
    const stream = byTier.get(tier);
    if (!stream) continue;
    const url = usableUrl(stream, avoidSet);
    if (!url) continue;
    const container = stream.container || (stream.codec === "flac" ? "flac" : "m4a");
    return {
      url,
      type: container === "mp4" ? "m4a" : container,
      quality: QUALITY_BY_TIER[tier] || quality || "high",
      bitRate: Math.round(stream.realBitrate || stream.bitrate || 0),
      size: stream.size || 0,
    };
  }
  throw fail("noStream", "汽水音乐的播放地址不可用");
}

// --- search ------------------------------------------------------------------

function carTracks(data) {
  const groups = Array.isArray(data && data.result_groups) ? data.result_groups : [];
  const group = groups.find((g) => g && (g.id === "tracks" || g.id === "top_results")) || groups[0];
  const items = group && Array.isArray(group.data) ? group.data : [];
  const tracks = [];
  for (const item of items) {
    const track = item && item.entity && item.entity.track;
    const mapped = trackFromCar(track);
    if (mapped) tracks.push(mapped);
  }
  return { tracks, group: group || null };
}

function carArtists(data) {
  const groups = Array.isArray(data && data.result_groups) ? data.result_groups : [];
  const group = groups.find((g) => g && g.id === "artists") || groups[0];
  const items = group && Array.isArray(group.data) ? group.data : [];
  const artists = [];
  for (const item of items) {
    const raw = item && item.entity && item.entity.artist;
    if (!raw) continue;
    const base = raw.base_info && typeof raw.base_info === "object" ? raw.base_info : raw;
    const mapped = artistFrom(base);
    if (mapped.id || mapped.name) artists.push(mapped);
  }
  return { artists, group: group || null };
}

function carPlaylists(data) {
  const groups = Array.isArray(data && data.result_groups) ? data.result_groups : [];
  const group = groups.find((g) => g && g.id === "playlists") || groups[0];
  const items = group && Array.isArray(group.data) ? group.data : [];
  const playlists = [];
  for (const item of items) {
    const raw = item && item.entity && item.entity.playlist;
    if (!raw) continue;
    const mapped = playlistFrom(raw);
    if (mapped.id) playlists.push(mapped);
  }
  return { playlists, group: group || null };
}

function albumsFromTracks(tracks) {
  const out = [];
  const seen = new Set();
  for (const track of tracks) {
    const album = track && track.album;
    if (!album || !album.id || seen.has(album.id)) continue;
    seen.add(album.id);
    out.push({
      id: album.id,
      name: album.name,
      imageUrl: album.imageUrl || "",
      artists: Array.isArray(track.artists) ? track.artists : [],
      released: album.released || "",
    });
  }
  return out;
}

function searchCursor(offset) {
  // 车机接口每页 20 条，游标按页边界给出；非整页偏移先取所在页再丢弃前面的条目。
  const base = Math.floor(offset / SEARCH_PAGE) * SEARCH_PAGE;
  return { start: String(base), skip: offset - base };
}

export async function search({ query, kind = "tracks", offset = 0, limit = 20, signal } = {}) {
  const q = text(query).trim();
  const type = text(kind || "tracks");
  const off = Math.max(0, Number(offset) || 0);
  const want = Math.min(Math.max(Number(limit) || 20, 1), 60);
  if (!q) return { more: false };
  if (type === "shows" || type === "users") return { more: false };
  const until = Date.now() + CALL_BUDGET;
  if (type === "tracks" || type === "albums") {
    const aligned = searchCursor(off);
    const collected = [];
    const seenTracks = new Set();
    let cursor = aligned.start;
    let more = false;
    for (let page = 0; page < 6 && collected.length < aligned.skip + want; page += 1) {
      if (Date.now() > until) break;
      const data = await carSearch("track", q, cursor, signal);
      const slice = carTracks(data);
      let added = 0;
      for (const track of slice.tracks) {
        if (seenTracks.has(track.id)) continue;
        seenTracks.add(track.id);
        collected.push(track);
        added += 1;
      }
      const next = text(slice.group && slice.group.next_cursor);
      more = !!(slice.group && slice.group.has_more);
      if (!more || !next || next === cursor || slice.tracks.length === 0 || added === 0) break;
      cursor = next;
    }
    const tracks = collected.slice(aligned.skip, aligned.skip + want);
    if (type === "tracks") return { tracks, more };
    return { albums: albumsFromTracks(tracks).slice(0, want), more };
  }
  if (type === "artists") {
    const aligned = searchCursor(off);
    const data = await carSearch("artist", q, aligned.start, signal);
    const slice = carArtists(data);
    return { artists: slice.artists.slice(aligned.skip, aligned.skip + want), more: !!(slice.group && slice.group.has_more) };
  }
  if (type === "playlists") {
    const aligned = searchCursor(off);
    const data = await carSearch("playlist", q, aligned.start, signal);
    const slice = carPlaylists(data);
    return { playlists: slice.playlists.slice(aligned.skip, aligned.skip + want), more: !!(slice.group && slice.group.has_more) };
  }
  if (type === "mixed") {
    const data = await carSearch("mixed", q, String(off), signal);
    const groups = Array.isArray(data && data.result_groups) ? data.result_groups : [];
    const tracksGroup = groups.find((g) => g && g.id === "tracks");
    const artistsGroup = groups.find((g) => g && g.id === "artists");
    const playlistsGroup = groups.find((g) => g && g.id === "playlists");
    const out = {};
    if (tracksGroup && tracksGroup.data) {
      const tracks = tracksGroup.data.map((i) => trackFromCar(i && i.entity && i.entity.track)).filter(Boolean);
      if (tracks.length) out.tracks = tracks;
    }
    if (artistsGroup && artistsGroup.data) {
      const artists = artistsGroup.data.map((i) => { const raw = i && i.entity && i.entity.artist; return raw ? artistFrom(raw.base_info || raw) : null; }).filter((a) => a && (a.id || a.name));
      if (artists.length) out.artists = artists;
    }
    if (playlistsGroup && playlistsGroup.data) {
      const playlists = playlistsGroup.data.map((i) => i && i.entity && i.entity.playlist ? playlistFrom(i.entity.playlist) : null).filter((p) => p && p.id);
      if (playlists.length) out.playlists = playlists;
    }
    return out;
  }
  return { more: false };
}

export async function suggest({ query, signal } = {}) {
  const q = text(query).trim();
  if (!q) return [];
  try {
    const data = await carSearch("suggest", q, 0, signal);
    const rows = Array.isArray(data && data.sugs) ? data.sugs : [];
    const out = [];
    const seen = new Set();
    for (const row of rows) {
      const word = text(row && row.suggestion).trim();
      if (!word || seen.has(word)) continue;
      seen.add(word);
      out.push(word);
    }
    return out;
  } catch (error) {
    if (error && error.code === "canceled") throw error;
    return [];
  }
}

// --- playlists / charts / albums / artists ----------------------------------

async function playlistDetailPage(id, cursor, count, signal) {
  const json = await pcRequest("/luna/playlist/detail", {
    method: "POST",
    body: { playlist_id: String(id), cursor: String(cursor || "0"), count: Number(count) || 30 },
    signal,
    timeout: 15000,
  });
  const resources = json && (Array.isArray(json.media_resources) ? json.media_resources : (Array.isArray(json.media_list) ? json.media_list : (Array.isArray(json.items) ? json.items : [])));
  const tracks = [];
  for (const item of resources) {
    const raw = item && item.entity ? (item.entity.track_wrapper ? item.entity.track_wrapper.track : item.entity.track) : null;
    const track = trackFrom(raw);
    if (track) tracks.push(track);
  }
  const next = json && json.next_cursor !== undefined && json.next_cursor !== null ? String(json.next_cursor) : "";
  return {
    playlist: json && json.playlist ? json.playlist : null,
    tracks,
    more: !!(json && json.has_more),
    next,
  };
}

async function chartPlaylist(chartId, signal) {
  const id = digits(chartId, "unavailable", "无效的汽水音乐榜单");
  try {
    const json = await pcRequest("/luna/charts/" + id, { signal });
    const chart = json && json.chart;
    if (chart) {
      const tracks = [];
      for (const row of Array.isArray(chart.track_ranks) ? chart.track_ranks : []) {
        const track = trackFrom(row && row.track);
        if (track) tracks.push(track);
      }
      const style = chart.style && typeof chart.style === "object" ? chart.style : {};
      return {
        id: "chart-" + id,
        name: text(chart.title),
        imageUrl: imageUrl(style.bg_url || null),
        description: text(style.desc),
        owner: "汽水音乐",
        trackCount: Number(chart.count_tracks) || tracks.length,
        tracks,
      };
    }
  } catch (error) {
    if (error && (error.code === "canceled" || error.code === "signIn")) throw error;
  }
  if (discoverCache) {
    const found = (discoverCache.charts || []).find((item) => String(item.id) === id);
    if (found) {
      const summary = chartSummaryPlaylist(found);
      summary.tracks = found.tracks.slice();
      return summary;
    }
  }
  throw fail("unavailable", "汽水音乐没有找到这个榜单");
}

export async function playlist({ id, signal } = {}) {
  const raw = text(id).trim();
  if (raw.indexOf("chart-") === 0) return chartPlaylist(raw.slice(6), signal);
  const playlistId = digits(raw, "unavailable", "无效的汽水音乐歌单");
  const until = Date.now() + CALL_BUDGET;
  const tracks = [];
  const seen = new Set();
  let cursor = "0";
  let info = null;
  let first = true;
  for (let page = 0; page < PLAYLIST_MAX_PAGES; page += 1) {
    if (Date.now() > until) break;
    const pageData = await playlistDetailPage(playlistId, cursor, PLAYLIST_PAGE, signal);
    if (first && pageData.playlist) info = pageData.playlist;
    first = false;
    for (const track of pageData.tracks) {
      if (seen.has(track.id)) continue;
      seen.add(track.id);
      tracks.push(track);
    }
    if (!pageData.more || !pageData.next || pageData.next === cursor) break;
    cursor = pageData.next;
  }
  if (!info) throw fail("unavailable", "汽水音乐没有找到这个歌单");
  const out = playlistFrom(info);
  out.id = playlistId;
  out.owner = out.owner || text(info.owner && (info.owner.nickname || info.owner.name));
  out.tracks = tracks;
  if (!out.trackCount || tracks.length > out.trackCount) out.trackCount = Math.max(out.trackCount, tracks.length);
  return out;
}

export async function album({ id, signal } = {}) {
  const albumId = digits(id, "unavailable", "无效的汽水音乐专辑");
  const json = await appRequest("/luna/albums/" + albumId + "?ignore_tracks=false", { signal });
  const info = json && json.album_info;
  if (!info) throw fail("unavailable", "汽水音乐没有找到这张专辑");
  const out = albumFrom(info);
  out.id = albumId;
  const tracks = [];
  for (const raw of Array.isArray(json.tracks) ? json.tracks : []) {
    const track = trackFrom(raw);
    if (track) tracks.push(track);
  }
  return { album: out, tracks };
}

function artistAlbumsFrom(json) {
  const out = [];
  for (const raw of Array.isArray(json && json.albums) ? json.albums : []) {
    const album = albumFrom(raw);
    if (album.id) out.push(album);
  }
  return out;
}

async function artistTrackPage(artistId, offset, limit, signal) {
  const size = Math.min(Math.max(Number(limit) || 50, 1), 50);
  const json = await appRequest("/luna/artists/" + artistId + "/tracks", { query: { cursor: String(Math.max(0, Number(offset) || 0)), count: size }, signal });
  const tracks = [];
  for (const raw of Array.isArray(json && json.tracks) ? json.tracks : []) {
    const track = trackFrom(raw);
    if (track) tracks.push(track);
  }
  const next = text(json && json.next_cursor);
  return { tracks, more: json && json.has_more !== undefined ? !!json.has_more : tracks.length >= size, next };
}

async function artistAlbumPage(artistId, signal) {
  const json = await appRequest("/luna/artists/" + artistId + "/albums", { query: { cursor: "0", count: 50 }, signal });
  return artistAlbumsFrom(json);
}

export async function artist({ id, signal } = {}) {
  const artistId = digits(id, "unavailable", "无效的汽水音乐歌手");
  const json = await appRequest("/luna/artists/" + artistId, { query: { locate_item_id: "" }, signal });
  const info = json && json.artist_info;
  if (!info) throw fail("unavailable", "汽水音乐没有找到这位歌手");
  const out = { artist: artistFrom(info), tracks: [], albums: [] };
  const hotTracks = Array.isArray(json.hot_tracks) ? json.hot_tracks.map(trackFrom).filter(Boolean) : [];
  const hotAlbums = Array.isArray(json.hot_albums) ? json.hot_albums.map((raw) => albumFrom(raw)).filter((a) => a.id) : [];
  let pageTracks = [];
  let pageAlbums = [];
  try {
    pageTracks = (await artistTrackPage(artistId, 0, 50, signal)).tracks;
  } catch (error) {
    if (error && (error.code === "canceled" || error.code === "signIn")) throw error;
  }
  try {
    pageAlbums = await artistAlbumPage(artistId, signal);
  } catch (error) {
    if (error && (error.code === "canceled" || error.code === "signIn")) throw error;
  }
  out.tracks = compactList(hotTracks.concat(pageTracks));
  out.albums = compactList(hotAlbums.concat(pageAlbums));
  return out;
}

// --- lyrics / stream exports -------------------------------------------------

export async function lyrics({ id, signal } = {}) {
  const detail = await trackDetail(id, signal);
  const content = text(detail.lyric.content);
  if (!content.trim()) return { lrc: "" };
  const translation = translationLrcOf(detail.lyric);
  const lines = parseKrc(content, translation);
  if (!lines.length) return { lrc: "" };
  const out = { lrc: lrcFromLines(lines), lines };
  if (translation) {
    // 只保留有逐字/句级文字的翻译 LRC 原文，Cloudy 会优先用 lines 里的 translation。
    out.translation = lines.map((line) => {
      const start = Math.max(0, Number(line.start) || 0);
      const minutes = Math.floor(start / 60000);
      const seconds = Math.floor((start % 60000) / 1000);
      const centis = Math.floor((start % 1000) / 10);
      const mm = minutes < 10 ? "0" + minutes : String(minutes);
      const ss = seconds < 10 ? "0" + seconds : String(seconds);
      const cc = centis < 10 ? "0" + centis : String(centis);
      return "[" + mm + ":" + ss + "." + cc + "]" + (line.translation || "");
    }).join("\n");
  }
  return out;
}

export async function stream({ id, quality = "high", avoid, signal } = {}) {
  return streamFor(id, quality || "high", avoid, signal);
}

// --- discover / feed ---------------------------------------------------------

let discoverCache = null;

function chartSummaryPlaylist(chart) {
  const tracks = Array.isArray(chart.tracks) ? chart.tracks : [];
  const preview = [];
  for (const track of tracks.slice(0, 3)) {
    const first = text(track.name);
    if (!first) continue;
    preview.push({ first, second: (track.artists || []).map((a) => text(a.name)).filter(Boolean).join(" / ") });
  }
  const out = {
    id: "chart-" + text(chart.id),
    name: text(chart.title),
    imageUrl: tracks.length && tracks[0].album ? text(tracks[0].album.imageUrl) : "",
    description: text(chart.desc) || ("共 " + tracks.length + " 首"),
    trackCount: tracks.length,
  };
  if (preview.length) out.preview = preview;
  return out;
}

async function loadDiscover(signal) {
  if (discoverCache && Date.now() - discoverCache.at < DISCOVER_TTL) return discoverCache;
  const json = await pcRequest("/luna/pc/discover", { method: "POST", body: {}, signal, timeout: 20000 });
  const playlists = [];
  const charts = [];
  const blocks = Array.isArray(json && json.blocks) ? json.blocks : [];
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "discover_feed_playlist") {
      for (const inner of Array.isArray(block.inner_block) ? block.inner_block : []) {
        const resources = Array.isArray(inner && inner.resources) ? inner.resources : [];
        for (const res of resources) {
          const raw = res && res.entity && res.entity.playlist;
          if (!raw) continue;
          const mapped = playlistFrom(raw);
          if (mapped.id) playlists.push(mapped);
        }
      }
    } else if (block.type === "discover_top_song_list") {
      for (const inner of Array.isArray(block.inner_block) ? block.inner_block : []) {
        if (!inner) continue;
        const tracks = [];
        for (const res of Array.isArray(inner.resources) ? inner.resources : []) {
          const raw = res && res.entity && res.entity.ranked_track && res.entity.ranked_track.track;
          const track = trackFrom(raw);
          if (track) tracks.push(track);
        }
        charts.push({ id: text(inner.inner_block_id), title: text(inner.title), desc: text(inner.desc), tracks });
      }
    }
  }
  discoverCache = { at: Date.now(), playlists: compactList(playlists), charts };
  return discoverCache;
}

async function feedTracks(limit, signal) {
  const want = Math.min(Math.max(Number(limit) || 6, 1), 30);
  const tracks = [];
  const seen = new Set();
  const played = [];
  for (let attempt = 0; attempt < 4 && tracks.length < want; attempt += 1) {
    const json = await pcRequest("/luna/pc/feed/song-tab", {
      method: "POST",
      body: { count: Math.min(want - tracks.length + 2, 10), feed_mode: "track", played_media: played },
      signal,
      timeout: 15000,
    });
    const items = Array.isArray(json && json.items) ? json.items : [];
    let added = 0;
    for (const item of items) {
      const raw = item && item.entity && item.entity.track_wrapper && item.entity.track_wrapper.track;
      const track = trackFrom(raw);
      if (!track || seen.has(track.id)) continue;
      seen.add(track.id);
      tracks.push(track);
      added += 1;
      played.push({ type: "track", media_id: track.id, duration: Math.round((track.duration || 0) / 1000), played_mills: -1 });
    }
    if (!added) break;
  }
  return tracks.slice(0, want);
}

async function playlistSquare(signal) {
  const json = await appRequest("/luna/feed/playlist-square", { method: "POST", body: { category_id: 0 }, signal });
  const items = Array.isArray(json && json.items) ? json.items : [];
  const out = [];
  for (const item of items) {
    const raw = item && item.entity && item.entity.playlist;
    if (!raw) continue;
    const mapped = playlistFrom(raw);
    if (mapped.id) out.push(mapped);
  }
  return out;
}

async function relatedTracks(seedId, count, signal) {
  const json = await appRequest("/luna/media/related", {
    method: "POST",
    body: { media_list: [{ id: seedId, type: "track" }], scene_name: "search", req_count: Math.min(Math.max(Number(count) || 10, 1), 20), full_media: true },
    signal,
  });
  const items = Array.isArray(json && json.items) ? json.items : [];
  const tracks = [];
  for (const item of items) {
    const raw = item && item.entity && item.entity.track_wrapper && item.entity.track_wrapper.track;
    const track = trackFrom(raw);
    if (track) tracks.push(track);
  }
  return tracks;
}

const discover = {
  async daily({ signal } = {}) {
    return feedTracks(10, signal);
  },
  async recommended({ signal } = {}) {
    const data = await loadDiscover(signal);
    return data.playlists;
  },
  async charts({ signal } = {}) {
    const data = await loadDiscover(signal);
    return data.charts.map(chartSummaryPlaylist).filter((item) => item.id && item.id !== "chart-");
  },
  async featured({ limit, signal } = {}) {
    const size = Math.min(Math.max(Number(limit) || 20, 1), 50);
    const list = await playlistSquare(signal);
    if (list.length) return list.slice(0, size);
    const data = await loadDiscover(signal);
    return data.playlists.slice(0, size);
  },
  async highQuality({ limit, signal } = {}) {
    const size = Math.min(Math.max(Number(limit) || 20, 1), 50);
    const list = await playlistSquare(signal);
    if (list.length) return list.slice(0, size);
    const data = await loadDiscover(signal);
    return data.playlists.slice(0, size);
  },
  async category({ category, limit, signal } = {}) {
    const keyword = text(category).trim();
    if (!keyword) return [];
    const size = Math.min(Math.max(Number(limit) || 20, 1), 50);
    const data = await carSearch("playlist", keyword, "0", signal);
    const slice = carPlaylists(data);
    return slice.playlists.slice(0, size);
  },
  async suggestions({ query, signal } = {}) {
    const keyword = text(query).trim();
    if (!keyword) return {};
    const settle = async (kind) => {
      try {
        return await carSearch(kind, keyword, "0", signal);
      } catch (error) {
        if (error && error.code === "canceled") throw error;
        return null;
      }
    };
    const results = await Promise.all([settle("track"), settle("artist"), settle("playlist")]);
    const tracks = results[0] ? carTracks(results[0]).tracks.slice(0, 4) : [];
    const artists = results[1] ? carArtists(results[1]).artists.slice(0, 4) : [];
    const playlists = results[2] ? carPlaylists(results[2]).playlists.slice(0, 4) : [];
    const albums = albumsFromTracks(tracks).slice(0, 4);
    const out = { order: [] };
    if (tracks.length) { out.tracks = tracks; out.order.push("tracks"); }
    if (artists.length) { out.artists = artists; out.order.push("artists"); }
    if (albums.length) { out.albums = albums; out.order.push("albums"); }
    if (playlists.length) { out.playlists = playlists; out.order.push("playlists"); }
    return out;
  },
};

// --- radio -------------------------------------------------------------------

const radio = {
  async fm({ signal } = {}) {
    const tracks = await feedTracks(6, signal);
    if (!tracks.length) throw fail("unavailable", "汽水音乐暂时没有推荐歌曲");
    return tracks;
  },
  async heartMode({ song, start, playlist: playlistSeed, signal } = {}) {
    let seed = text(song || start || playlistSeed).trim();
    if (seed.indexOf(":") >= 0) seed = seed.slice(seed.lastIndexOf(":") + 1);
    if (/^\d+$/.test(seed)) {
      try {
        const list = await relatedTracks(seed, 10, signal);
        const filtered = list.filter((track) => track.id !== seed);
        if (filtered.length) return filtered;
      } catch (error) {
        if (error && error.code === "canceled") throw error;
      }
    }
    return feedTracks(6, signal);
  },
};

// --- comments ----------------------------------------------------------------

function threadTrackId(thread) {
  const match = /^(?:track:)?(\d+)$/.exec(text(thread).trim());
  if (!match) throw fail("unavailable", "无效的汽水音乐评论主题");
  return match[1];
}

async function commentsFor(trackId, offset, limit, signal) {
  const id = digits(trackId, "unavailable", "无效的汽水音乐歌曲 ID");
  const size = Math.min(Math.max(Number(limit) || 20, 1), 50);
  const off = Math.max(0, Number(offset) || 0);
  const json = await appRequest("/luna/pc/comments", {
    query: { group_id: id, cursor: String(off), count: size, group_type: 0, sort_type: "hot" },
    signal,
  });
  const rows = json && (Array.isArray(json.comments) ? json.comments : (Array.isArray(json.data) ? json.data : []));
  const comments = [];
  for (const row of rows) {
    const mapped = commentFrom(row);
    if (mapped) comments.push(mapped);
  }
  return {
    comments,
    total: Number(json && (json.count !== undefined ? json.count : (json.total_count !== undefined ? json.total_count : comments.length))) || comments.length,
    more: !!(json && json.has_more),
  };
}

export async function comments({ trackId, id, offset = 0, limit = 20, signal } = {}) {
  const page = await commentsFor(trackId !== undefined ? trackId : id, offset, limit, signal);
  if (Number(offset) === 0 && page.comments.length > 3) page.hot = page.comments.slice(0, 3);
  return page;
}

const threads = {
  async comments({ thread, offset = 0, limit = 20, signal } = {}) {
    const page = await commentsFor(threadTrackId(thread), offset, limit, signal);
    if (Number(offset) === 0 && page.comments.length > 3) page.hot = page.comments.slice(0, 3);
    return page;
  },
};

// --- account / login ---------------------------------------------------------

async function fetchMe(cookie, signal) {
  const json = await pcRequest("/luna/pc/me", { cookie, signal, timeout: 12000 });
  const info = json && (json.my_info || (json.data && json.data.my_info) || json.user || json);
  if (!info || typeof info !== "object") return null;
  const id = text(info.id !== undefined ? info.id : (info.user_id !== undefined ? info.user_id : (info.user && info.user.id)));
  if (!id) return null;
  const name = text(info.nickname || info.name || info.simple_display_name || (info.user && info.user.nickname));
  const out = { id, name };
  const avatar = imageUrl(info.medium_avatar_url || info.larger_avatar_url || info.avatar_url || info.avatar_thumb || info.medium_avatar || null);
  if (avatar) out.imageUrl = avatar;
  return out;
}

export async function account({ signal } = {}) {
  const session = currentSession();
  if (!session) return null;
  try {
    return await fetchMe(session, signal);
  } catch (error) {
    if (error && (error.code === "signIn" || error.code === "canceled")) return null;
    throw error;
  }
}

function parseCookieString(input) {
  const out = {};
  const pairs = text(input).split(";");
  for (const pair of pairs) {
    const index = pair.indexOf("=");
    if (index <= 0) continue;
    const name = pair.slice(0, index).trim();
    const value = pair.slice(index + 1).trim();
    if (name) out[name] = value;
  }
  return out;
}

function mergeSetCookies(jar, setCookies) {
  for (const line of setCookies || []) {
    const first = text(line).split(";")[0];
    const index = first.indexOf("=");
    if (index <= 0) continue;
    const name = first.slice(0, index).trim();
    const value = first.slice(index + 1).trim();
    if (!name) continue;
    if (!value) delete jar[name];
    else jar[name] = value;
  }
  return jar;
}

function jarString(jar) {
  const parts = [];
  for (const key of Object.keys(jar)) {
    if (jar[key]) parts.push(key + "=" + jar[key]);
  }
  return parts.join("; ");
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(fail("canceled", "已取消登录"));
      return;
    }
    let timer = null;
    const onAbort = () => {
      if (timer) clearTimeout(timer);
      reject(fail("canceled", "已取消登录"));
    };
    if (signal && typeof signal.addEventListener === "function") signal.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => {
      if (signal && typeof signal.removeEventListener === "function") signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
  });
}

function passportCommon() {
  // 与官方 PC 客户端（LunaPC 3.7.0）扫码登录一致的 passport lite 参数。
  // 旧版 2.4.13 / normal 参数在手机确认后会被网关拒答「系统繁忙」。
  const ids = deviceIds();
  return {
    aid: "386088",
    device_id: ids.did,
    iid: ids.iid,
    cdid: ids.cdid || "",
    device_platform: "PC",
    version_code: "3.7.0",
    version_name: "3.7.0",
    channel: "official",
    os: "Windows",
    language: "zh",
    passport_jssdk_version: "4.2.3",
    passport_jssdk_type: "lite",
    is_from_ttaccountsdk: "1",
    account_sdk_source: "web",
  };
}

export async function signIn(args = {}) {
  const signal = args && args.signal;
  const jar = {};
  let stage = "qrcode";
  let lastCode = "";
  try {
    host.signInPrompt({ text: "正在获取汽水音乐登录二维码…" });
    await registerDevice(signal);
    const common = passportCommon();
    const portrait = verifyPortraitId();
    const authHeaders = Object.assign({ "user-agent": UA_PC, accept: "application/json" }, passportTraceHeaders(portrait));
    const got = await httpJson(
      API + "/passport/web/get_qrcode/?" + toQuery(Object.assign({}, common, {
        next: "https://api.qishui.com",
        need_logo: "false",
        need_short_url: "false",
        is_new_login: "1",
      })),
      { headers: authHeaders, signal, timeout: 15000 },
    );
    mergeSetCookies(jar, got.cookies);
    const envelope = got.json || {};
    const data = envelope.data || {};
    const code = Number(data.error_code) || 0;
    if (code !== 0) {
      lastCode = String(code);
      throw new Error(text(data.description) || text(envelope.message) || "汽水音乐没有返回登录二维码");
    }
    if (!data.qrcode || !data.token) throw new Error("汽水音乐没有返回登录二维码");
    const qrImage = text(data.qrcode);
    const token = text(data.token);
    const expiresAt = Number(data.expire_time) > 0 ? Number(data.expire_time) * 1000 : Date.now() + 300000;
    const hardStop = Math.min(expiresAt, Date.now() + 480000);
    host.signInPrompt({ qrImage, text: "请使用汽水音乐或抖音 App 扫一扫登录" });
    let scanned = false;
    let polls = 0;
    let resend = false;
    let resendTried = false;
    let bizParams = null;
    while (true) {
      if (signal && signal.aborted) throw fail("canceled", "已取消登录");
      if (Date.now() > hardStop) throw new Error("二维码已过期，请重新登录");
      const formFields = {
        need_logo: "false",
        need_short_url: "false",
        is_frontier: "true",
        token,
        is_new_login: "1",
        next: "https://api.qishui.com",
      };
      if (resend && bizParams) Object.assign(formFields, bizParams);
      const form = new URLSearchParams(formFields).toString();
      const headers = Object.assign({
        "user-agent": UA_PC,
        accept: "application/json",
        "content-type": "application/x-www-form-urlencoded",
      }, passportTraceHeaders(portrait, form));
      const cookie = jarString(jar);
      if (cookie) headers.cookie = cookie;
      const pollQuery = Object.assign({}, common);
      if (resend) pollQuery.isResend = "true";
      let poll;
      try {
        poll = await httpJson(API + "/passport/web/check_qrconnect/?" + toQuery(pollQuery), { method: "POST", headers, body: form, signal, timeout: 12000 });
      } catch (error) {
        if (error && error.code === "canceled") throw error;
        // 单次轮询网络失败不结束登录，二维码仍在有效期内就继续。
        polls += 1;
        if (polls > 4 && Date.now() + 1500 > expiresAt) throw error;
        await sleep(1500, signal);
        continue;
      }
      polls += 1;
      mergeSetCookies(jar, poll.cookies);
      const env = poll.json || {};
      const info = env.data || {};
      const errCode = Number(info.error_code) || 0;
      const status = text(info.status).toLowerCase();
      if (errCode !== 0) {
        lastCode = String(errCode);
        stage = scanned || status === "scanned" || status === "2" ? "confirm" : "poll";
        if (errCode === 2046) {
          if (resendTried) throw new Error("二次验证已通过，但汽水音乐仍要求验证，请刷新二维码后重试");
          stage = "verify";
          const decision = mergeVerifyDecision(env);
          if (!decision.verify_portrait_id) decision.verify_portrait_id = portrait;
          host.signInPrompt({ qrImage, text: "汽水音乐要求完成安全验证，正在打开验证窗口…" });
          const verifyResult = await runVerifyHelper(decision, {
            device_id: common.device_id,
            install_id: common.iid,
            did: common.device_id,
            iid: common.iid,
            device_platform: "PC",
            version_code: common.version_code,
          }, signal);
          if (!verifyResult || verifyResult.status !== true) {
            const reason = text(verifyResult && verifyResult.message);
            if (reason && /取消|cancel/i.test(reason)) throw fail("refused", "已取消安全验证");
            throw new Error("安全验证未完成" + (reason ? "：" + reason : "") + "，请重新登录后再试");
          }
          bizParams = normalizeVerifyParams(decision.biz_params);
          resend = true;
          resendTried = true;
          host.signInPrompt({ qrImage, text: "安全验证已完成，正在继续登录…" });
          continue;
        }
        throw new Error(text(info.description) || text(env.message) || "汽水音乐扫码登录失败");
      }
      if (status === "scanned" || status === "2") {
        stage = "confirm";
        resend = false;
        bizParams = null;
        if (!scanned) {
          scanned = true;
          host.signInPrompt({ qrImage, scanned: true, text: "已扫码，请在手机上确认登录" });
        }
        await sleep(1500, signal);
        continue;
      }
      if (status === "expired" || status === "4") {
        stage = "poll";
        throw new Error("二维码已过期，请重新登录");
      }
      if (status === "refused" || status === "rejected") {
        stage = "confirm";
        throw fail("refused", "已在手机上取消登录");
      }
      if (status === "confirmed" || status === "3" || info.session_cookie || info.auth) {
        stage = "profile";
        if (info.session_cookie) mergeSetCookies(jar, parseCookiePairs(info.session_cookie));
        if (info.auth && info.auth.sessionid) jar.sessionid = text(info.auth.sessionid);
        const cookieText = jarString(jar);
        if (!cookieText) throw new Error("汽水音乐没有返回登录凭据");
        let profile = null;
        let profileError = null;
        try {
          profile = await fetchMe(cookieText, signal);
        } catch (error) {
          if (error && error.code === "canceled") throw error;
          profileError = error;
        }
        if (!profile) {
          const reason = profileError && profileError.message ? "：" + profileError.message : "";
          throw new Error("汽水音乐登录态校验失败" + reason + "，请刷新二维码后重试");
        }
        saveSession(cookieText);
        clearCaches();
        noteAuth("ok", "", { stage: "done" });
        notifyAccountChanged();
        host.signInPrompt({ text: "登录成功" });
        return profile;
      }
      // 'new' / '1' 或未知状态：等待扫码。
      stage = "poll";
      await sleep(1500, signal);
    }
  } catch (error) {
    const message = text(error && error.message);
    if (error && error.code === "canceled") noteAuth("canceled", "已取消登录", { stage });
    else noteAuth("failed", message || "登录失败", { stage, code: lastCode });
    throw error;
  }
}

function parseCookiePairs(cookieText) {
  const jar = parseCookieString(cookieText);
  const out = [];
  for (const key of Object.keys(jar)) out.push(key + "=" + jar[key]);
  return out;
}

export async function signOut() {
  clearSession();
  clearCaches();
  noteAuth("signout", "");
  notifyAccountChanged();
}

// --- library (needs a session) ----------------------------------------------

let myPlaylistsCache = null;
let likedIdsCache = null;

function requireSession() {
  const session = currentSession();
  if (!session) throw fail("signIn", "请先登录汽水音乐");
  return session;
}

async function myPlaylistRows(signal) {
  requireSession();
  if (myPlaylistsCache && Date.now() - myPlaylistsCache.at < 30000) return myPlaylistsCache.rows;
  const rows = [];
  let cursor = "0";
  for (let page = 0; page < 6; page += 1) {
    const json = await pcRequest("/luna/pc/me/playlist", { query: { cursor, count: 50 }, signal });
    const list = json && (Array.isArray(json.playlists) ? json.playlists : (Array.isArray(json.data && json.data.playlists) ? json.data.playlists : []));
    for (const row of list) rows.push(row);
    const next = text(json && json.next_cursor !== undefined ? json.next_cursor : json && json.cursor);
    const hasMore = json && json.has_more !== undefined ? !!json.has_more : (next && next !== cursor && list.length >= 50);
    if (!list.length || !hasMore || !next || next === cursor) break;
    cursor = next;
  }
  myPlaylistsCache = { at: Date.now(), rows };
  return rows;
}

function likedRow(rows) {
  const list = Array.isArray(rows) ? rows : [];
  return list.find((row) => Number(row && row.type) === 1) || list.find((row) => /喜欢/.test(text(row && (row.title || row.name)))) || null;
}

function playlistFlags(row, liked) {
  const flags = { mine: true };
  if (liked && row && String(row.id) === String(liked.id)) flags.fixed = true;
  return flags;
}

export async function playlists(args = {}) {
  const rows = await myPlaylistRows(args.signal);
  const liked = likedRow(rows);
  const out = [];
  for (const row of rows) {
    const mapped = playlistFrom(row, playlistFlags(row, liked));
    if (mapped.id) out.push(mapped);
  }
  out.sort((a, b) => (b.fixed ? 1 : 0) - (a.fixed ? 1 : 0));
  return out;
}

export async function liked({ offset = 0, signal } = {}) {
  requireSession();
  const rows = await myPlaylistRows(signal);
  const row = likedRow(rows);
  if (!row) return { tracks: [], more: false, total: 0 };
  const off = Math.max(0, Number(offset) || 0);
  const page = await playlistDetailPage(String(row.id), off, 30, signal);
  const total = Number(row.count_tracks) || Number(page.playlist && page.playlist.count_tracks) || page.tracks.length;
  return { tracks: page.tracks, more: page.more, total };
}

async function likedIDs(signal) {
  if (likedIdsCache && Date.now() - likedIdsCache.at < 60000) return likedIdsCache.ids;
  const rows = await myPlaylistRows(signal);
  const row = likedRow(rows);
  if (!row) return [];
  const ids = [];
  let cursor = "0";
  for (let page = 0; page < LIKED_MAX_PAGES; page += 1) {
    const pageData = await playlistDetailPage(String(row.id), cursor, LIKED_PAGE, signal);
    for (const track of pageData.tracks) ids.push(track.id);
    if (!pageData.more || !pageData.next || pageData.next === cursor) break;
    cursor = pageData.next;
  }
  likedIdsCache = { at: Date.now(), ids };
  return ids;
}

export async function isLiked({ ids, signal } = {}) {
  const list = Array.isArray(ids) ? ids.map(String) : [];
  const out = {};
  if (!currentSession()) {
    for (const id of list) out[id] = false;
    return out;
  }
  const likedIds = await likedIDs(signal);
  const set = new Set(likedIds);
  for (const id of list) out[id] = set.has(id);
  return out;
}

export async function like({ id, on, signal } = {}) {
  requireSession();
  const trackId = digits(id, "unavailable", "无效的汽水音乐歌曲 ID");
  if (on) {
    await pcRequest("/luna/pc/me/collection/media", {
      method: "POST",
      body: { scene: "track", collect_action: 1, media: [{ id: trackId, type: "track" }] },
      signal,
    });
  } else {
    await pcRequest("/luna/pc/me/collection/media/delete", {
      method: "POST",
      body: { media: [{ id: trackId, type: "track" }] },
      signal,
    });
  }
  likedIdsCache = null;
  myPlaylistsCache = null;
}

export async function createPlaylist({ name, signal } = {}) {
  requireSession();
  const title = text(name).trim();
  if (!title) throw fail("unavailable", "歌单需要一个名字");
  const json = await pcRequest("/luna/pc/me/playlist", { method: "POST", body: { name: title, is_private: false }, signal });
  const raw = json && (json.playlist || (json.data && json.data.playlist));
  if (!raw || !raw.id) throw new Error("汽水音乐没有返回新歌单的 ID");
  const out = playlistFrom(raw, { mine: true });
  out.tracks = [];
  myPlaylistsCache = null;
  return out;
}

export async function renamePlaylist({ id, name, signal } = {}) {
  requireSession();
  const title = text(name).trim();
  if (!title) throw fail("unavailable", "歌单需要一个名字");
  await pcRequest("/luna/pc/me/playlist/update", { method: "POST", body: { playlist_id: digits(id), name: title }, signal });
  myPlaylistsCache = null;
}

export async function deletePlaylist({ id, signal } = {}) {
  requireSession();
  await pcRequest("/luna/pc/me/playlist/delete", { method: "POST", body: { playlist_ids: [digits(id)] }, signal });
  myPlaylistsCache = null;
  likedIdsCache = null;
}

function mediaItems(trackIds) {
  const list = Array.isArray(trackIds) ? trackIds : [];
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    const id = digits(raw, "unavailable", "无效的汽水音乐歌曲 ID");
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, type: "track" });
  }
  if (!out.length) throw fail("unavailable", "没有要添加的歌曲");
  return out;
}

export async function addToPlaylist({ id, trackIds, signal } = {}) {
  requireSession();
  await pcRequest("/luna/pc/me/playlist/media/append", { method: "POST", body: { playlist_id: digits(id), media: mediaItems(trackIds) }, signal });
  myPlaylistsCache = null;
}

export async function removeFromPlaylist({ id, trackIds, signal } = {}) {
  requireSession();
  await pcRequest("/luna/pc/me/playlist/media/delete", { method: "POST", body: { playlist_id: digits(id), media: mediaItems(trackIds) }, signal });
  myPlaylistsCache = null;
}

export async function recent({ signal } = {}) {
  if (!currentSession()) return [];
  const json = await pcRequest("/luna/pc/me/recently-played", { query: { cursor: "0", count: 50 }, signal });
  const rows = json && (Array.isArray(json.tracks) ? json.tracks : (Array.isArray(json.data) ? json.data : []));
  const out = [];
  for (const row of rows) {
    const track = trackFrom(row && row.entity && row.entity.track_wrapper ? row.entity.track_wrapper.track : row);
    if (track) out.push(track);
  }
  return out;
}

async function playlistSummary(id, signal) {
  const raw = text(id).trim();
  if (raw.indexOf("chart-") === 0) {
    const chartId = raw.slice(6);
    try {
      const json = await pcRequest("/luna/charts/" + digits(chartId), { signal });
      const chart = json && json.chart;
      if (chart) {
        const tracks = (Array.isArray(chart.track_ranks) ? chart.track_ranks : []).map((row) => trackFrom(row && row.track)).filter(Boolean);
        const style = chart.style && typeof chart.style === "object" ? chart.style : {};
        return {
          id: "chart-" + chartId,
          name: text(chart.title),
          imageUrl: imageUrl(style.bg_url || null),
          description: text(style.desc),
          owner: "汽水音乐",
          trackCount: Number(chart.count_tracks) || tracks.length,
        };
      }
    } catch (error) {
      if (error && (error.code === "canceled" || error.code === "signIn")) throw error;
    }
    if (discoverCache) {
      const found = (discoverCache.charts || []).find((item) => String(item.id) === chartId);
      if (found) return chartSummaryPlaylist(found);
    }
    throw fail("unavailable", "汽水音乐没有找到这个榜单");
  }
  const playlistId = digits(raw, "unavailable", "无效的汽水音乐歌单");
  const page = await playlistDetailPage(playlistId, "0", 1, signal);
  if (!page.playlist) throw fail("unavailable", "汽水音乐没有找到这个歌单");
  const out = playlistFrom(page.playlist);
  out.id = playlistId;
  return out;
}

async function libraryDetails(ids, signal) {
  const list = [];
  const seen = new Set();
  for (const raw of Array.isArray(ids) ? ids : []) {
    const id = text(raw).trim();
    if (!/^\d+$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    list.push(id);
  }
  if (!list.length) return [];
  const json = await appRequest("/luna/media", {
    method: "POST",
    body: { scene: "", media: list.map((id) => ({ id, type: "track" })) },
    signal,
  });
  const rows = json && Array.isArray(json.media) ? json.media : [];
  const byId = new Map();
  for (const row of rows) {
    const raw = row && row.entity && row.entity.track_wrapper ? row.entity.track_wrapper.track : row && row.entity && row.entity.track;
    const track = trackFrom(raw);
    if (track) byId.set(track.id, track);
  }
  const out = [];
  for (const id of list) {
    const track = byId.get(id);
    if (track) out.push(track);
  }
  return out;
}

const library = {
  async userPlaylists({ signal } = {}) {
    if (!currentSession()) return { made: [], saved: [] };
    const rows = await myPlaylistRows(signal);
    const liked = likedRow(rows);
    const made = [];
    for (const row of rows) {
      const mapped = playlistFrom(row, playlistFlags(row, liked));
      if (mapped.id) made.push(mapped);
    }
    made.sort((a, b) => (b.fixed ? 1 : 0) - (a.fixed ? 1 : 0));
    return { made, saved: [] };
  },
  async summary({ id, signal } = {}) {
    return playlistSummary(id, signal);
  },
  async likedIds({ signal } = {}) {
    if (!currentSession()) return [];
    return likedIDs(signal);
  },
  async details({ ids, signal } = {}) {
    return libraryDetails(ids, signal);
  },
  async artistSongs({ id, limit, offset, signal } = {}) {
    const artistId = digits(id, "unavailable", "无效的汽水音乐歌手");
    return artistTrackPage(artistId, offset || 0, limit || 50, signal);
  },
  async artistAlbums({ id, signal } = {}) {
    const artistId = digits(id, "unavailable", "无效的汽水音乐歌手");
    return { albums: await artistAlbumPage(artistId, signal), more: false };
  },
};

// --- download ----------------------------------------------------------------

const download = {
  async stream({ id, quality, signal } = {}) {
    return streamFor(id, quality || "high", [], signal);
  },
};

export const cloudy = {
  discover,
  radio,
  library,
  threads,
  download,
};

// --- settings action (diagnostics) ------------------------------------------

function maskUid(value) {
  const raw = text(value).trim();
  if (!raw) return "-";
  if (raw.length <= 4) return raw;
  return raw.slice(0, 2) + "****" + raw.slice(-2);
}

function formatTime(ms) {
  const at = Number(ms);
  if (!Number.isFinite(at) || at <= 0) return "";
  try {
    const d = new Date(at);
    const pad = (n) => (n < 10 ? "0" + n : String(n));
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  } catch (ignored) {
    return "";
  }
}

export async function action({ key } = {}) {
  if (key !== "diagnose") throw fail("unsupported", "未知的操作：" + text(key));
  const session = currentSession();
  const ring = keychain();
  const ids = deviceIds();
  const lines = [];
  if (session) {
    let name = "";
    let uid = "";
    try {
      const json = await pcRequest("/luna/pc/me", { signal: undefined, timeout: 8000 });
      const info = json && (json.my_info || (json.data && json.data.my_info) || json);
      uid = text(info && info.id);
      name = text(info && info.nickname);
    } catch (error) {
      uid = "";
    }
    if (uid || name) {
      lines.push("账号：已登录" + (name ? " " + name : "") + (uid ? "（UID " + maskUid(uid) + "）" : ""));
    } else {
      lines.push("账号：已保存登录凭据（本次校验未通过，可尝试重新登录）");
    }
    lines.push(ring ? "凭据：保存在 Cloudy 钥匙串（不显示 Cookie）" : "凭据：保存在插件存储（不显示 Cookie）");
  } else {
    lines.push("账号：未登录（匿名可使用搜索、播放免费曲目与试听片段）");
    lines.push("凭据：无");
  }
  lines.push("设备：设备 ID " + maskUid(ids.did) + "（已持久化）");
  const last = lastAuth();
  if (last) {
    const labels = { ok: "成功", canceled: "已取消", signout: "已退出登录", expired: "登录已失效", failed: "失败" };
    const label = labels[String(last.result)] || "失败";
    const message = text(last.message);
    const extra = [];
    const stageNames = { qrcode: "获取二维码", poll: "等待扫码", confirm: "手机确认", verify: "安全验证", profile: "校验登录态", done: "完成" };
    if (last.stage && stageNames[text(last.stage)]) extra.push("阶段 " + stageNames[text(last.stage)]);
    if (last.code) extra.push("错误码 " + text(last.code));
    const detail = [message, extra.join("，")].filter(Boolean).join("；");
    lines.push("最近登录：" + (formatTime(last.at) || "-") + " · " + label + (detail ? "（" + detail + "）" : ""));
  } else {
    lines.push("最近登录：暂无记录");
  }
  lines.push("音质：标准 / 高品 / 极高均为 AAC（h5 接口不提供无损档）");
  lines.push("插件版本：" + PLUGIN_VERSION);
  return lines.join("\n");
}
