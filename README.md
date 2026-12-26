# 囧次元 guoapp 模块

给 [Xanerix/guoapp](https://github.com/Xanerix/guoapp) 用的囧次元（jcy555.com）站源模块。协议移植自 [muedsa/plugscape-plugin-jcy](https://github.com/muedsa/plugscape-plugin-jcy) 的 MagicSDK V3 实现（MIT）。

## 功能

- 分类：站点 `type/listActive` 返回的动漫分类（空值由应用「全部」承担）
- 目录：「全部」走 `home/recommend`（空结果回退 `video/modules` 聚合），其余分类走 `video/categoryList`，每页 20 条
- 搜索：`video/search`
- 详情：`video/detail` + `resolve/episodes`，剧集取首条线路（按 `video.player` 顺序），并把同一集的所有线路代码记入缓存
- 播放：`resolve/qualities` → `resolve/exchange`，跳过 VIP 档位，优先最高清晰度，`playlist.segments` 自动拼成内嵌 M3U8
- 自动换线：当前线路失败（如 4205 该线路暂时无法播放）时，依次尝试其他 `code` 线路、同标题的其它作品条目
- 封面：统一转 HTTPS，豆瓣 `imgN.doubanio.com` 归一为 `img9.doubanio.com`；`baseUrl` 设为 `https://news.qq.com` 作为封面 Referer，裸连各图床（新浪/腾讯/爱奇艺/百度/豆瓣等）不再 403；声明 `cover` 能力修复历史缓存封面
- 协议：动态寻址 `/api/v1/resolve`、`bootstrap.jpg` 隐写密钥、V3 封包（MagicXOR/RC4/TEA/ChaCha20/Blowfish/自定义 Base64 + HMAC-SHA256）
- 设备标识：每安装生成 `android-<16位hex>`，通过 `host.saveState` 持久化
- 缓存：寻址域名 6h、引导密钥 12h、分类 6h；密钥请求遇到失败自动刷新一次 bootstrap

## 安装

1. 用 Release 里的 `jcy-<版本>.zip`，或自行打包：

```bash
cd guoapp-module-jcy
python3 scripts/sync_upstream.py   # 同时生成 dist/jcy-<版本>.zip
```

2. 打开小果影视「我的 › 模块」，从文件选择 zip 或填入 Release zip 直链安装。
3. 安装后到站源列表启用「囧次元」。

模块 zip 很薄：只含 `manifest.json` 与 `main.js`，上限 8 MB。

## 自动同步上游

`.github/workflows/sync-upstream.yml` 每天 UTC 03:23 检查上游 `muedsa/plugscape-plugin-jcy@main`，也可以手动 `workflow_dispatch` 或 `repository_dispatch`（类型 `upstream-update`）触发。

同步脚本 `scripts/sync_upstream.py` 做四件事：

1. 从上游 `src/consts.ts` 抽取全部协议常量（APP_ID、寻址节点、默认主机、隐写根密钥、默认密钥、超时、分类表、过滤正则），重写 `main.js` 里 `SYNC CONSTANTS` 标记之间的块。
2. 把新解析出的主机并入 `manifest.json` 的 `hosts`（保留旧主机）。
3. 版本号 patch +1，重新打 zip、写 `dist/SHA256SUMS`、更新 `index.json`。
4. 记录上游 commit 与 14 个协议参考文件的 sha256 到 `upstream-lock.json`。若 `magic.ts`、`bootstrap.ts`、`api.ts` 等移植参考文件发生变化，工作流会创建 issue，提示人工复核 `main.js` 对应实现（常量与打包仍自动完成）。

有变化会提交到默认分支（包括 `dist/` 里的 zip）；版本号变化时自动创建 `v<版本>` Release 并上传 zip。

协议文件漂移时，旧哈希会保留在 `upstream-lock.json` 的 `files` 里，新哈希记在 `pending_protocol_files`，后续同步会持续提醒。人工复核并完成移植后，手动触发 workflow 并勾选 `ack_protocol`（或本地运行 `python3 scripts/sync_upstream.py --ack-protocol`）确认接受新哈希。

`manifest.json` 的 `hosts` 每次同步都按当前常量重建，旧主机自动清理，手动加的主机不会保留。

手动修改 `main.js` 后要发布时，手动触发 workflow 并勾选 `release`，会强制 patch 版本 +1、打包并创建 Release；也可以先手动改 `manifest.json` 的版本号，再触发一次普通同步。

## 运行时同步

- 常量在打包时同步；运行时的域名由模块请求 `/api/v1/resolve` 动态获取并写入缓存，新域名通过 `host.setDynamicHosts` 注册（`dynamicHosts` 为 `script` 模式）。
- 引导密钥 `bootstrap.jpg` 在运行时自动刷新，不用改模块。

## 文件

| 文件 | 说明 |
| --- | --- |
| `manifest.json` | 模块清单（`api: 2`、动态域名、search/cover 能力） |
| `main.js` | 模块实现，单文件、同步函数 |
| `scripts/sync_upstream.py` | 上游常量同步、协议文件漂移检测、打包 |
| `.github/workflows/sync-upstream.yml` | 定时/手动自动同步与发布 |
| `upstream-lock.json` | 上游 commit 与文件 sha256（首次运行生成） |
| `index.json` | guoapp 模块商店条目（供 `guoapp-modules/index` 收录使用） |

## 限制

- guoapp 模块要求同步返回；模块内网络请求全部通过 `host.fetch` 同步完成。
- 上游协议代码不会自动移植，只自动同步常量与打包。
- 上游 `ADULT_RE` / `NON_ANIME_CAT_RE` 过滤保留，列表只返回动漫条目。
- 仅支持在线播放；下载由应用负责。
