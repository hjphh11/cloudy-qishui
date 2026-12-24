# 汽水音乐 · Cloudy 音源插件

把[汽水音乐](https://www.qishui.com/)接进 [Cloudy](https://github.com/nya-owo/cloudy)，同时保持 MyGo Music 的基础音源导出。本目录就是一个可直接安装的插件文件夹。

## 它是怎么接进来的

[Folia 二创版](https://github.com/2706521883-lgtm/folia-qishui)接汽水的方式是：Electron 隐藏窗口 / `bdms.node` 生成 `X-Helios`、`X-Medusa` 签名 → 调 PC 接口拿带 `#auth=` 的加密直链 → 本机回环代理用 AES-CTR 解密 MP4 后喂给播放器。这种方案依赖 Windows 原生模块和本地 HTTP 服务，moejs 插件运行时做不到。

这个插件走的是另一种已经公开验证过的匿名路径，**不需要签名、不需要解密、不需要本地解密代理**；只有扫码登录遇到风控二次验证时，才会临时启动一个本地辅助程序（见下文「登录与播放权益」）：

| 用途 | 接口 | 说明 |
| --- | --- | --- |
| 搜索 / 联想 | `open.douyin.com/api/luna/v1/platform/search/` | 车机开放接口，匿名可用，无签名 |
| 曲目详情 / 取流 / 歌词 | `api.qishui.com/luna/h5/track_v2?track_id=…&device_platform=web` | 关键就是 `device_platform=web`；返回多档 AAC（M4A）直链、KRC 逐字歌词与翻译，音频**本身不加密** |
| 专辑 / 歌手 / 歌单 / 评论 | `/luna/albums/:id`、`/luna/artists/:id`、`/luna/playlist/detail`、`/luna/pc/comments` | 匿名可读 |
| 发现页 / 推荐流 / 歌单广场 | `/luna/pc/discover`、`/luna/pc/feed/song-tab`、`/luna/feed/playlist-square` | 带 PC 公共参数与 `LunaPC` UA 即可 |
| 扫码登录 | `/passport/web/get_qrcode/`、`/passport/web/check_qrconnect/` | 纯 HTTP 即可取二维码并轮询，无需浏览器签名 |
| 账号歌单 / 红心 | `/luna/pc/me/*` | 使用扫码后的 Cookie |

## 功能

- **搜索**：单曲、歌手、歌单，以及按单曲结果归并的专辑；支持翻页与搜索联想
- **播放**：三档 AAC（标准 64k / 高品 128k / 极高 256k），按可用档位向下回退，支持 `avoid` 跳过坏主机并自动切备用地址
- **歌词**：KRC 逐字时间轴（`lines[].words`）+ 中文翻译（`translation`），同时给出 LRC 文本
- **专辑 / 歌手 / 歌单**：完整详情；歌单自动翻页合并并去重（单歌单最多 1000 首）
- **发现页**（`cloudy.discover`）：每日推荐（推荐流）、推荐歌单、三大榜单（热歌榜 / 新歌榜 / 欧美榜，点开可取完整榜单）、精选歌单、分类歌单、搜索联想建议
- **私人 FM / 心动模式**（`cloudy.radio`）：FM 拉推荐流；心动模式以当前歌曲取相似歌曲
- **评论**（`cloudy.threads`）：读取评论与热评（只读）
- **下载**（`cloudy.download`）：与播放同源，Cloudy 可直接下载可播的音频
- **账号**（可选）：抖音 App 扫码登录，凭据保存在 Cloudy 钥匙串（`secrets`）；登录后可读自己的歌单、我喜欢的音乐、红心状态，并支持红心 / 建歌单 / 改名 / 删歌单 / 加减歌曲；会员账号按账号权益取流
- **诊断**：插件设置页「登录与音源状态」按钮显示账号、凭据保存位置、设备标识与最近一次登录结果（不显示 Cookie）

## 安装

1. 打开 Cloudy 的 **设置 › 插件 › 添加插件…**，选择本目录（`cloudy-qishui`），或从 [Releases](https://github.com/hjphh11/cloudy-qishui/releases) 安装打包好的 `cloudy-qishui-<版本>.zip`（也可以直接填仓库地址 `hjphh11/cloudy-qishui`）。
2. 在音源里选择「汽水音乐」。
3. 想当主平台使用的话，在插件详情页点「登录」，用抖音 App 扫码确认，然后在登录窗口左侧选中「汽水音乐」并「设为主平台」。

也可以直接复制到 Cloudy 的 `%APPDATA%\Cloudy\plugins\installed\qishui` 后重启 Cloudy。

> 通过「添加插件…」重新安装本地插件会清空该插件已保存的登录凭据，需要重新扫码；已安装后只想升级，直接替换目录里的 `plugin.json` 与 `index.js` 再重启 Cloudy 即可保留登录。

### Cloudy 版本要求

- **1.5.5-preview.5 及以上（推荐）**：支持插件账号行、多音源登录窗口与「设为主平台」，可直接扫码登录汽水音乐。
- **1.5.5-preview.4 及更早**：没有插件账号入口，无法从界面扫码登录（搜索、播放、歌词、发现页等匿名功能仍可用）；请先升级 Cloudy。

## 登录与播放权益

- **不登录**：搜索、播放、歌词、专辑 / 歌手 / 歌单、发现页、推荐流、评论全部可用。VIP 曲目只会拿到 **30 / 60 秒试听片段**，这些曲目会带 `vip` + `preview` 标记；免费曲目可播完整版。
- **登录后**：请求会带上账号 Cookie，能读取账号歌单与红心；是否能播完整 VIP 曲目取决于该账号在汽水音乐的会员权益。若歌曲只返回试听片段，播放条仍显示整首时长。
- 扫码登录参数与官方 PC 客户端对齐（passport lite jssdk 4.2.3、`LunaPC/3.7.0`、官方设备注册），并全程携带二维码下发的 Cookie。若仍提示「系统繁忙」，点弹窗里的「刷新二维码」重试；设置页的「登录与音源状态」会记录失败阶段（等待扫码 / 手机确认 / 安全验证 / 校验登录态）与平台错误码。
- **二次安全验证（错误码 2046）**：新设备或风控会触发。插件会自动启动自带辅助程序 `bin/qishui-verify.exe`，用 Edge / Chrome 打开一个本地验证窗口加载汽水官方验证组件，完成后自动继续登录。首次使用需要在 Cloudy 的插件权限提示里**允许运行程序**。若浏览器窗口没有自动弹出，可在 Cloudy 的诊断/日志中按提示手动打开本地地址；这是浏览器拦截自动弹窗时的兜底。
- 会话失效时自动清除登录、写入失效记录，并通知 Cloudy 刷新账号。

## 音质

| 插件里的 id | 显示 | 对应汽水档位 | 实际格式 |
| --- | --- | --- | --- |
| `standard` | 标准 64k AAC | `medium` | M4A（AAC-LC），约 64 kbps |
| `high` | 高品 128k AAC | `higher` | M4A（AAC-LC），约 128 kbps |
| `highest` | 极高 256k AAC | `highest` | M4A（AAC-LC），约 256 kbps |

h5 取流接口匿名（以及非会员）只返回这三档；`lossless` / `hi_res` / `spatial` 只出现在权益矩阵里，没有对应直链，因此插件不声明「无损」。请求的档位不存在时自动选较低的最优档。

## 权限说明

- `permissions.network`：只申请 `open.douyin.com`（车机搜索）与 `api.qishui.com`（曲目、歌词、歌单、发现、账号），没有 `*` 通配。封面图片与音频 CDN 由 Cloudy 自己加载，不需要额外的网络权限或 `requestHeaders`。
- `cloudy.services`：`secrets`（把登录 Cookie 存进系统钥匙串，没有钥匙串时退回插件存储）与 `emit`（会话失效时通知 Cloudy 刷新账号）。
- `permissions.process`：仅 `bin/qishui-verify.exe`，**只在扫码登录遇到 2046 二次验证时启动**（源码在 `helper/`，无第三方运行时依赖）。它只监听 `127.0.0.1` 随机端口，用临时浏览器配置打开汽水官方验证组件，把结果交回插件；不读取、不保存账号 Cookie。

## 已知限制

- 未登录 / 非会员只能听 VIP 曲目的试听片段；完整播放依赖账号权益。
- 2046 二次验证的浏览器窗口依赖本机 Edge 或 Chrome；若两者都没有安装，只能使用默认浏览器（可能因跨域限制无法完成验证）。
- 汽水 h5 接口不提供无损档，插件最高为 256k AAC。
- 「专辑」搜索是按单曲结果归并的近似结果；汽水匿名专辑搜索接口目前返回空。
- 评论仅支持读取，不支持点赞 / 发表 / 删除。
- 不支持播客、一起听、云盘、听歌识曲、歌词翻译以外的歌词特效等扩展。
- 不实现拖拽调整歌单顺序（`library.moveTracks` 未导出）。
- 汽水接口并非公开稳定 API，若上游路径、公共参数或字段变化，插件可能需要更新。
- 本项目为第三方独立插件，与汽水音乐 / 抖音 / 字节跳动均无关联，仅供个人学习研究使用。

## 开发与测试

根目录 `index.js` 即插件入口，无需构建。`bin/qishui-verify.exe` 是预编译好的 Windows 辅助程序；修改 `helper/` 后需要 Go 1.22+ 重新编译：

```bash
cd helper && go build -trimpath -ldflags "-s -w" -o ../bin/qishui-verify.exe .
```

```bash
# 离线单元测试（mock fetch，默认执行，35 项）
npm test

# 真实请求汽水接口的联调测试（3 组）
npm run test:live
```

Windows PowerShell：

```powershell
$env:QISHUI_LIVE = "1"; node --test tests/live.test.mjs
```

测试文件：

- `tests/core.test.js`：搜索 / 联想 / 播放档位与回退 / 歌词 KRC 解析 / 专辑 / 歌手 / 歌单 / 榜单
- `tests/cloudy.test.js`：发现页 / 推荐流 / 电台 / 评论 / 下载 / 资料库读取
- `tests/login.test.js`：扫码登录 / 设备注册 / 2046 二次验证与重发 / 账号 / 退出 / 过期清理 / 资料库读写 / 诊断
- `tests/live.test.mjs`：真实接口联调（默认跳过，需 `QISHUI_LIVE=1`）

## 参考项目

- [2706521883-lgtm/folia-qishui](https://github.com/2706521883-lgtm/folia-qishui)：Folia 的汽水音源实现（原生签名 + CENC 解密思路）
- [guowenye/qishui-api](https://github.com/guowenye/qishui-api)：车机开放接口搜索、公开元数据与 h5 取流路径
- [Yinxe/qishui-api](https://github.com/Yinxe/qishui-api)：PC 客户端端点、`/luna/h5/track_v2` 与匿名可用性实测
- [lane128/mygo-music-qishui](https://github.com/lane128/mygo-music-qishui)：MyGo Music 的汽水插件（辅助程序 + 原生登录窗口方案）
- [Cloudy 插件规范](https://github.com/nya-owo/cloudy-netease/blob/main/docs/plugins.zh-CN.md)

## 许可

MIT License，见 [LICENSE](LICENSE)。
