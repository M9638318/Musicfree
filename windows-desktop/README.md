# MusicFree Windows 桌面版（增强版）

本目录是本仓库 Android 增强版的 **Windows 桌面端源码**，基于上游 [maotoumao/MusicFreeDesktop](https://github.com/maotoumao/MusicFreeDesktop)（AGPL-3.0）修改，把 Android 增强版新增的功能移植到了 Windows 桌面端。

> 非官方个人修改版，与原作者无关；不内置任何音源、不提供任何破解功能。其他平台（Android / HarmonyOS / macOS / Linux）请前往上游仓库。

## 与 Android 增强版对齐的功能

- **TXT 歌单导入（后台匹配）**：左侧边栏「创建的歌单」旁的导入按钮或本地歌单页工具栏进入导入页。
  - 支持拖放 / 选择 TXT 文件；自动识别 UTF-8、UTF-8 BOM、UTF-16 LE/BE、GBK、GB2312、GB18030、Big5 编码。
  - 支持 `歌名 - 歌手`、`歌名 - 歌手 - 专辑`、`歌名、歌手、专辑…`、竖线 / 斜杠 / 逗号 / Tab / 多空格分隔、纯歌名、序号 / 项目符号 / 表头 / 空行 / 重复行、键值块等格式；可切换 `歌名-歌手` / `歌手-歌名` 顺序。
  - 聚合多个插件后台匹配（并发 2，单插件搜索超时 8 秒），按歌名 / 歌手 / 专辑 / 版本标签打分，最多保留 5 个候选；无歌手、多个相近版本或低分统一进入「待确认」，可手动改选候选、跳过、单首重新匹配。
  - 匹配时校验 `getMediaSource` 与试听片段并过滤，探测异常不阻断；任务进度持久化到 `userData/playlist-text-import.json`，退出应用后可恢复继续；支持暂停 / 继续 / 重新匹配全部 / 保存进度；最后按 TXT 原始顺序创建本地歌单。
- **试听片段自动换源**：播放中按实测时长（90s / 120s / 0.6 比例）及 96kbps × 60s 字节估算识别试听片段，自动在其他插件找完整版本并尽量恢复播放位置；每首歌每次播放最多触发一次，本地歌曲跳过，手动切换音质后不覆盖，失败回退原错误处理。设置 → 播放 → 试听片段自动换源（默认开启）。
- **外文歌词自动翻译**：插件没有译文时按行翻译为简体中文并回填，时间轴不变；中文歌词、纯音乐跳过；已有译文不覆盖；有道 / 腾讯翻译为主，可填自己的百度翻译 AppID/密钥、DeepL API Key 作为后备；带磁盘缓存与失败降级。设置 → 歌词 → 歌词增强（默认开启，说明中已告知歌词原文会发送给第三方翻译服务）。
- **歌词缺失时自动跨插件搜索**：当前插件没有可用歌词且未手动关联歌词时，按插件顺序在其他歌词插件搜索（单插件 5 秒、总计 15 秒），切歌即取消，不覆盖手动关联的歌词。设置 → 歌词 → 歌词增强（默认关闭）。
- **现有音效系统保持不变**：未改动原有音效页面和相关代码。

## 下载安装

安装包在 **[本仓库 Releases](https://github.com/M9638318/Musicfree/releases)** 的 Windows 版本中发布（标签 `windows-v1.0.2`）。

- 系统要求：Windows 10 / 11 x64。
- 安装包为 NSIS 安装向导：默认安装到 `C:\Program Files\MusicFree`，创建开始菜单快捷方式，可在「应用和功能」中卸载；桌面快捷方式可选（默认不勾选）；会注册音频文件「打开方式」、`.mfeffect` 音效包关联和 `musicfree://` 协议；卸载时保留用户数据（`%APPDATA%`）。

## 编译方案

### 方式一：GitHub Actions 自动构建（推荐）

推送后在本仓库 Actions 页面手动运行 **Build Windows Desktop** 工作流（`workflow_dispatch`），会自动：

1. 使用 Windows runner、Node.js 22、pnpm 9 安装依赖；
2. 执行 `pnpm run package` 生成 `out/MusicFree-win32-x64/`；
3. 通过仓库内嵌的 Inno setup 动作编译 `release/build-windows.iss`，生成安装包并上传为 Artifact；
4. 推送 `windows-v*` 标签时自动创建 Release 并上传安装包。

### 方式二：在 Windows 本机构建

环境要求：Node.js 22、pnpm 9、Windows 10/11 x64。可选安装 [Inno Setup 7](https://jrsoftware.org/isdl.php)（构建定制界面安装包）或 NSIS 3.x（构建标准向导安装包）。

```powershell
cd windows-desktop
pnpm install --frozen-lockfile

# 类型检查 / 单元测试 / 代码检查
npx tsc --noEmit -p tsconfig.json
pnpm test
pnpm run lint

# 1. 打包出可执行目录 out\MusicFree-win32-x64\
$env:NODE_ENV = "production"
pnpm run package
```

安装包二选一：

**A. 标准 NSIS 安装包（无需额外配置）**

```powershell
# 安装 NSIS 3.x 后
makensis /INPUTCHARSET UTF8 release\build-windows.nsi
# 产物：out\MusicFreeSetup.exe
```

**B. 上游 Inno Setup 定制界面安装包**

```powershell
# 安装 Inno Setup 7 后（项目使用 ISCC.exe）
& "C:\Program Files (x86)\Inno Setup 7\ISCC.exe" `
  "/DMyAppVersion=1.0.2" `
  "/DMyAppId=E7F1A6D2-5B3C-4F80-9A7E-2C6D4B8F1A90" `
  .\release\build-windows.iss
# 产物：out\MusicFreeSetup.exe
```

> 打包时请确保 `out\MusicFree-win32-x64\` 中没有 `portable\` 目录，否则程序会按便携模式把数据写到程序目录。

### 方式三：Linux 上交叉打包（本次交付产物的构建方式）

本次安装包在 Linux 容器内完成：先 `pnpm install` 安装依赖，再执行 `electron-forge package --platform=win32 --arch=x64`，最后用从 Ubuntu 镜像提取的 Linux 版 `makensis`（NSIS 3.08）编译 `release/build-windows.nsi`。

```bash
cd windows-desktop
pnpm install --frozen-lockfile
NODE_ENV=production npx electron-forge package --platform=win32 --arch=x64
# 需要 Linux 版 makensis（NSIS >= 3.08），并设置 NSISDIR 指向 NSIS 共享数据目录
makensis /INPUTCHARSET UTF8 release/build-windows.nsi
# 产物：out/MusicFreeSetup.exe
```

说明：Linux 上无法运行 Inno Setup 的 `ISCC.exe`（需要 Windows / Wine），所以交叉构建使用 NSIS 脚本；在 Windows 上两种安装包脚本都可用。

## 目录说明

- `src/`：Electron 主进程、preload、渲染进程（React 19 + TypeScript）源码
  - `src/infra/playlistTextImport/`：TXT 歌单导入（主进程解码 / 探测、渲染进程状态机、公共解析与匹配）
  - `src/infra/lyricTranslate/`：歌词翻译（主进程服务、缓存、多服务商与渲染进程桥）
  - `src/common/trialDetect.ts`、`src/renderer/mainWindow/core/trackPlayer/trialSwitch.ts`：试听判定与自动换源
  - `src/renderer/mainWindow/core/trackPlayer/{autoLyricSearch,lyricManager,lyricManagerDeps}.ts`：歌词自动搜索与自动翻译
  - `src/renderer/mainWindow/pages/PlaylistTextImportPage/`：TXT 导入页面
- `release/build-windows.iss`：上游 Inno Setup 安装包脚本（定制界面）
- `release/build-windows.nsi`：本分支新增的 NSIS 安装包脚本（标准向导）
- `res/`：图标等资源；`forge.config.ts`、`config/`：electron-forge 与 webpack 配置

## 已知限制

- 安装包在 Linux 容器中交叉构建，尚未在 Windows 实机安装运行验证；如安装或运行异常请提交 Issue。
- 腾讯翻译接口在开发容器出口访问受限（503），未验证国内网络可用性；有道翻译已实测英文→中文可用；百度 / DeepL 需要自行填写密钥。
- 用户填写的翻译 API 密钥以明文保存在本机应用配置中，请勿在公用电脑上填写。

## 致谢与协议

基于 [maotoumao/MusicFreeDesktop](https://github.com/maotoumao/MusicFreeDesktop) 修改，遵循 AGPL-3.0 协议；原始版权归原作者所有。打包、二次分发请保留上游与本仓库出处，请勿用于商业用途或作为破解/收费版本宣传。