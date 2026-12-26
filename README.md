# 囧次元 guoapp 模块

给 [Xanerix/guoapp](https://github.com/Xanerix/guoapp) 用的囧次元（jcy555.com）站源模块。协议逆向自囧次元官方安卓版的 MagicSDK V3 实现。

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
python3 scripts/release.py --no-bump   # 生成 dist/jcy-<版本>.zip
```

2. 打开小果影视「我的 › 模块」，从文件选择 zip 或填入 Release zip 直链安装。
3. 安装后到站源列表启用「囧次元」。

模块 zip 很薄：只含 `manifest.json` 与 `main.js`，上限 8 MB。

## 跟随囧次元更新

本模块没有上游，协议常量与算法来自对囧次元官方安卓版的逆向。跟随更新靠两件事：

1. **健康检查**：`.github/workflows/health-check.yml` 每天北京时间 12:30 检查 jcy555.com 的安卓版本号（与 `jcy-version.json` 基线对比），并用模拟宿主直连真实接口跑分类/目录/搜索/详情/播放解析。发现新版或接口异常时自动开 issue 报警。
2. **人工移植**：协议变动时下载官网新版 APK 解包分析，把新密钥/算法移植进 `main.js`，验证后发版。常量级变化（根密钥、APP_ID、默认主机）改 `main.js` 顶部 `CONSTANTS` 块即可；服务器日常轮换的主密钥/签名密钥和域名由模块运行时自动获取，不用改代码。

移植完成后更新 `jcy-version.json` 基线到新版号，并关闭报警 issue。

## 发布

手动触发 Actions 的 **Release module** workflow：版本号留空则 patch +1，也可以填指定版本。它会跑测试、打包 zip、提交版本号并创建 GitHub Release。本地打包用 `python3 scripts/release.py`（同样 patch +1，`--no-bump` 只重新打包当前版本）。

`manifest.json` 的 `hosts` 每次打包都按 `main.js` 常量重建，旧主机自动清理，手动加的主机不会保留。

## 运行时同步

- 运行时的域名由模块请求 `/api/v1/resolve` 动态获取并写入缓存，新域名通过 `host.setDynamicHosts` 注册（`dynamicHosts` 为 `script` 模式）。
- 引导密钥 `bootstrap.jpg` 在运行时自动刷新，不用改模块。

## 文件

| 文件 | 说明 |
| --- | --- |
| `manifest.json` | 模块清单（`api: 2`、动态域名、search/cover 能力） |
| `main.js` | 模块实现，单文件、同步函数 |
| `scripts/release.py` | 版本 bump、hosts 重建、打包 zip 与 SHA |
| `scripts/health_check.js` | 模拟宿主直连真实接口的健康检查 |
| `scripts/check_jcy_version.py` | 检查 jcy555.com 安卓版本号 |
| `.github/workflows/health-check.yml` | 每日版本+接口健康检查，异常开 issue |
| `.github/workflows/release.yml` | 手动发布 |
| `jcy-version.json` | 已适配的囧次元安卓版本基线 |
| `index.json` | guoapp 模块商店条目（供 `guoapp-modules/index` 收录使用） |

## 限制

- guoapp 模块要求同步返回；模块内网络请求全部通过 `host.fetch` 同步完成。
- 协议变动不会自动移植，健康检查只负责报警，移植需人工解包分析。
- `ADULT_RE` / `NON_ANIME_CAT_RE` 过滤保留，列表只返回动漫条目。
- 仅支持在线播放；下载由应用负责。
