<div align="center">

<img src="./src/assets/images/app-icon.png" width="120" alt="">

# MusicFree

**中文** | [English](./readme-en.md)

![GitHub Repo stars](https://img.shields.io/github/stars/M9638318/Musicfree)
![GitHub forks](https://img.shields.io/github/forks/M9638318/Musicfree)
![GitHub License](https://img.shields.io/github/license/M9638318/Musicfree)
![GitHub Downloads (all assets, all releases)](https://img.shields.io/github/downloads/M9638318/Musicfree/total)
![GitHub Issues](https://img.shields.io/github/issues/M9638318/Musicfree)

</div>

> [!IMPORTANT]
> **本仓库是 [maotoumao/MusicFree](https://github.com/maotoumao/MusicFree) 的个人修改版（非官方），提供 Android（arm64-v8a）与 Windows 桌面版（x64）安装包。** 修改内容是把 TXT 歌单导入做完整，并补上外文歌词自动翻译、试听片段自动换源、歌词缺失时自动跨插件搜索等；其余功能与界面沿用上游。Windows 桌面端源码位于 [`windows-desktop/`](./windows-desktop)，功能与 Android 增强版对齐。原版（Android / HarmonyOS）与上游桌面版（macOS / Linux 等）请前往上游仓库。本仓库遵循上游的开源协议与使用约定，代码版权归原作者所有。

## 简介

本仓库基于上游 MusicFree 修改。上游是一个插件化、定制化、无广告的免费音乐播放器，支持 Android 与 HarmonyOS，适配手机、平板、折叠屏与车机横屏；本分支构建 Android release 安装包，并在 [`windows-desktop/`](./windows-desktop) 中维护移植了相同增强功能的 Windows 桌面版（基于上游 MusicFreeDesktop）。

- 上游仓库：<https://github.com/maotoumao/MusicFree>
- 上游桌面版仓库：<https://github.com/maotoumao/MusicFreeDesktop>（本分支 Windows 桌面源码见 [`windows-desktop/`](./windows-desktop)）
- 上游文档/插件说明：<https://musicfree.catcat.work>（本仓库不会通过上游公众号发布更新）

> [!NOTE]
> - 如果你在其他的平台看到收费版/无广告版/破解版，都是假的，本来就是开源项目，**遇到收费版请直接举报**；
> - 本分支是个人自用后的分享，更新频率不定，请谨慎使用；**本分支不是官方版本，与原作者及上游公众号无关**；
> - 软件的第三方插件、及其所产生的数据与本软件无关，请合理合法使用，可能产生的版权数据请及时删除；
> - **请不要以 VIP/破解版为噱头进行宣传**；本仓库与上游一样**不内置任何音源、不提供任何破解功能**，示例插件基于互联网公开接口封装，并过滤掉 VIP、试听、付费歌曲；
> - 如果希望写文章介绍本项目，请**如实陈述**，不要增加不实功能，并注明这是基于上游 MusicFree 的个人修改版；描述冲突的地方以实际代码与本仓库为准。

## 本分支的修改

- **TXT 歌单导入**：首页 → 歌单区右上角「⋮」→「从 TXT 文件导入歌单」。支持后台匹配、断点续跑、播放可用性校验、试听片段剔除；导入页内置 [GoMusic · 歌单导出](https://music.unmeta.cn/) 指引，并支持「歌名 - 歌手」/「歌手 - 歌名」行顺序切换。
- **外文歌词自动翻译**：插件未提供译文时自动翻译成简体中文并缓存在本机；已有译文时默认显示，可在歌词区切换。
- **试听片段自动换源**：播放中实测时长明显短于标称时长时，自动从其他已启用插件查找同一首歌的完整版并提示；每首歌只自动换一次，不影响本地音乐。
- **音效回退（系统均衡器）**：上游自研音效引擎（均衡器 / 音效 / 音效包）为闭源组件，只在官方签名包启用；本分支在非官方签名包打开音效时自动改用 **Android 系统均衡器**（开关、设备预设、手动频段，功能取决于设备支持），设备不支持时仍会提示并以原声播放。
- **局域网多设备同步播放**：同一 Wi‑Fi 下安装本版的多台 Android 设备，可由一台主设备统一控制播放、进度与媒体音量，其余设备同步跟随；主设备还能把任意从设备提拔为主设备。入口：**播放页最底部的「局域网同步」主设备 / 从设备快捷选择**（没有歌曲时也能切换），或播放页右上角「⋮ → 局域网同步播放」、设置 → 播放 → 局域网同步播放。从设备会自动校准与主设备的时钟差并按主设备时钟对齐，同步帧携带完整曲目信息以保证各设备播放同一首歌；各设备仍用自己的插件独立解码，实际误差约 100～300 毫秒（受网络与蓝牙耳机延迟影响）。
- **增量更新（免重装 APK）**：**备份与恢复 → 增量更新**，可在线检查并下载 JS 补丁包（`.mfpatch`），也可手动导入本地补丁文件；校验 SHA256 与宿主版本后重启生效，不必每次等待完整 APK 编译安装。涉及原生模块的改动仍需安装新 APK。
- **自包含构建**：TagLib、utfcpp 原生源码已内联到仓库，无需初始化子模块；GitHub Actions 使用仓库自带的 `android/app/debug.keystore` 为 release 包签名，可直接覆盖安装历史版本。
- **Windows 桌面版**：在 [`windows-desktop/`](./windows-desktop) 中基于上游 MusicFreeDesktop 实现了与 Android 版对齐的增强：TXT 歌单导入（拖放 / 编码检测 / 多插件后台匹配 / 断点续跑 / 候选改选 / 创建本地歌单）、试听片段自动换源、外文歌词自动翻译（有道 / 腾讯为主，可填百度翻译 AppID/密钥、DeepL Key 后备）、歌词缺失时自动跨插件搜索；设置页新增对应开关与说明，未改动原有音效系统。
- 其余播放、歌词、主题、本地音乐、备份恢复等功能与上游保持一致。本分支的新增记录见 [changelog.md](./changelog.md) 与 [Releases](https://github.com/M9638318/Musicfree/releases)。

## 特性

- **插件化**：本软件仅仅是一个播放器，本身**并不集成**任何平台的任何音源。在线搜索、播放、歌单导入等功能全部基于**插件**，本地音乐可直接播放；本仓库同样不内置任何插件。
- **插件支持的功能**：搜索（音乐、专辑、歌手、歌单）、播放、专辑与歌手详情、榜单、推荐歌单、评论、导入单曲与歌单、获取歌词等。
- **TXT 歌单导入**（本分支重点增强）：见下方 [TXT 歌单导入](#txt-歌单导入)。
- **本地音乐**：扫描设备与 SD 卡中的音频（含 m4b 有声书），按文件夹 / 专辑 / 歌手浏览；也可以从系统文件管理器「用 MusicFree 打开」。
- **歌词**：歌词缓存、显示歌词译文、时间偏移、手动搜索与关联、自定义编辑；本分支新增**外文歌词自动翻译**（设置 → 歌词）。Android 支持桌面歌词卡与状态栏歌词两种悬浮形态。
- **播放**：自研播放引擎，支持定时关闭、播放速率、移动网络播放开关、失败自动换源、与其他应用同时播放；本分支新增**试听片段自动换源**（设置 → 播放）；音效页在非官方签名包自动使用**系统均衡器**。
- **外观与主题**：浅色 / 深色 / 跟随系统，可创建多套自定义主题，每套主题有自己的配色与背景图，强调色可从主题背景图自动取色。
- **多形态适配**：手机竖横屏、平板、折叠屏与车机宽屏各有专门的布局（分栏详情、并排的封面与歌词等）。
- **备份与恢复**：导出到本机或 WebDAV，可按内容勾选。恢复前可预览，歌单与收藏歌单可选择追加或替换。
- **隐私**：应用数据默认保存在本机。选择上传到 WebDAV 时会上传所选备份内容。本软件不会收集你的任何个人信息。

## 增量更新（免重装 APK）

从 v1.0.8 起，可在「备份与恢复」页面底部的「增量更新」使用：

1. **在线更新**：点「检查在线更新」→ 发现新补丁后「下载并安装」→「立即重启」；
2. **本地导入**：把 `.mfpatch` 补丁文件传到手机，点「导入本地补丁文件」选择它 →「立即重启」；
3. **回退**：点「回退到内置版本」可随时回到 APK 自带的版本，重启后生效。

补丁包为 zip，内含 `manifest.json`（版本、最低宿主版本、bundle SHA256）与 Hermes 编译后的 `bundle.jsbundle`。安装前会依次校验整包与 bundle 的 SHA256、宿主能力版本；启动加载前再次校验，损坏会自动回退内置 bundle。

**适用范围**：纯 JS 的界面、入口、文案、解析与同步逻辑更新可通过补丁下发；新增 Android 原生模块、改权限或升级 React Native 仍需发布完整 APK。补丁也不能新增图片等原生资源。

开发者生成补丁：`node scripts/build-js-patch.mjs --version js-1.0.8.1 --notes "更新说明"`，产出 `.mfpatch` 与 `hot-update.json`。

## 局域网同步播放

多台安装本版的 Android 手机连接同一 Wi‑Fi 时：

1. 在主设备打开播放页最底部的「局域网同步」，点「设为主设备」（或在播放页右上角 ⋮ → 局域网同步播放、设置 → 播放 → 局域网同步播放里选择）；没有歌曲时也可以先设置角色；
2. 在其余设备用同样的入口点「设为从设备」，它们会自动被发现；
3. 主设备切歌 / 播放暂停 / 拖动进度 / 调节媒体音量，所有从设备自动跟随并播放同一首歌；
4. 需要换主设备时，在主设备面板点某台从设备旁的「改为主设备」，或直接在目标设备选「设为主设备」。

从设备会周期性向主设备发时钟探测（ping/pong）校准两台设备的系统时间差，面板会显示时钟是否已对齐与实测同步偏差；各设备用自己的插件独立解码同一首歌（同步帧携带完整曲目信息，含内嵌音源与插件透传字段），不是采样级同源，实际误差约 100～300 毫秒。各设备需启用相同插件，且建议关闭省电限制以保持后台跟随。

## TXT 歌单导入

把其他平台导出的 TXT 歌曲列表批量匹配并加入 MusicFree 歌单。

> [!TIP]
> **没有 TXT 歌单？** 使用 **[GoMusic · 歌单导出](https://music.unmeta.cn/)** 获取：粘贴公开歌单链接或酷狗码 → 核对歌曲数量 → 选择格式「歌名 - 歌手」或「歌手 - 歌名」（需要保留 Live / Remix / 伴奏等版本信息时勾选「原始歌名」）→ 点击「复制结果」或下载 TXT → 回到本 App 导入。无需登录音乐账号，仅读取公开歌单文本；超过 500 首可开启「每批 500 首」分批导出，私密歌单请先设为公开。

### 使用步骤

1. 先安装并启用至少一个音源插件（见下方「插件」）。
2. 打开 **首页 → 歌单区右上角「⋮」→ 从 TXT 文件导入歌单**；页面内点「从 GoMusic 导出 TXT 歌单」可直接打开 <https://music.unmeta.cn/>。
3. 按 TXT 的行顺序选择「歌名 - 歌手」或「歌手 - 歌名」（页面内可随时切换，切换后会提示重新选择文件），再选择 TXT 文件。
4. 点「开始智能匹配」：匹配在**后台**运行，返回其他页面不会中断，完成后会弹出提示；中途退出或重启后可从已完成的进度**继续匹配**。
5. 匹配结果会校验播放地址与音频大小，自动剔除「搜得到但放不了」和「只有约 30 秒试听」的候选；每条结果可点开切换候选版本或取消匹配。
6. 点「添加 N 首到歌单」保存，可选择已有歌单或新建。

### 支持的 TXT 格式

- 每行一首：`歌名 - 歌手`、`歌手 - 歌名`（可在导入页切换）、仅歌名
- 分列文本：`Tab` / `|` / `/` / `,` 分隔，第三列可填专辑名，自动跳过表头
- 键值行：`歌名：晴天 歌手：周杰伦 专辑：叶惠美`
- 允许序号或项目符号前缀；支持 UTF-8 / UTF-16 编码（不支持 GBK/GB18030，请先转为 UTF-8）；单文件不超过 2 MB、1000 首

### 匹配与播放说明

- **匹配阶段**：调用插件获取播放地址，并用 1 字节 Range 请求探测音频大小，过滤无地址、报错、空地址及试听片段。
- **播放阶段**：如果实测播放时长明显短于标称时长（如只播约 30 秒），会自动从其他已启用插件查找同一首歌的完整版并提示；可在 **设置 → 播放 → 试听片段自动换源** 关闭。
- **边界**：自动换源需要至少两个可用音源插件；如果所有已装插件都只有试听版，就无法找到完整版，只能手动更换插件或音源。播放可用性取决于插件本身，本项目不提供音源。

### 外文歌词自动翻译

- 插件未提供译文时，自动把外文歌词翻成简体中文并缓存在本机，下次直接读取缓存；翻译失败或行数不匹配时保留原文。
- 可在 **设置 → 歌词 → 自动翻译外文歌词** 关闭。

## 插件

### 插件简介

插件本质上是一个满足插件协议的 CommonJS 模块，定义了搜索、播放、专辑与歌手详情、导入歌单、获取歌词等函数。插件开发者只需要关心输入输出逻辑，分页、缓存等都交给 MusicFree 处理。插件开发文档见 [这里](https://musicfree.catcat.work/plugin/introduction.html)。

需要注意的是：

- 如果你使用第三方插件，请自行鉴别插件的安全性（*不要安装来路不明的东西*），因第三方恶意插件导致的损失与本软件无关；
- 插件使用过程中可能会产生某些和本软件无关的版权数据，插件以及插件产生的任何数据与本软件无关，请使用者自行斟酌、及时删除。本软件不提倡也不会提供任何破解行为，你可以搭建自己的离线音乐仓库使用。

### 插件使用

安装路径为「侧边栏 → 插件管理 → 右上角添加插件 → 从网络地址安装 / 从本地文件安装」，支持 `.js` 文件和 `.json` 描述文件。示例插件见 [这个仓库](https://github.com/maotoumao/MusicFreePlugins)，可以直接从网络安装：<https://raw.gitcode.com/maotoumao/MusicFreePlugins/raw/master/plugins.json>。上游过滤了 VIP、试听、付费歌曲，本项目同样不提供破解或绕过 VIP 的插件。

订阅源可在「侧边栏 → 插件管理 → 右上角菜单 → 订阅源管理 → 添加订阅源」中管理。除上述上游示例仓库外，社区也有第三方插件订阅；它们由第三方维护，本项目不内置、不背书，请自行鉴别安全性与合规性。

图文版使用说明见上游站点：<https://musicfree.catcat.work/usage/mobile/install-plugin.html>

## 下载

本分支自行构建的安装包在 **[本项目 Releases](https://github.com/M9638318/Musicfree/releases)** 发布。

### Windows 桌面版（x64）

- 直接下载：[MusicFree-1.0.2-win32-x64-setup.exe](https://github.com/M9638318/Musicfree/releases/download/windows-v1.0.2/MusicFree-1.0.2-win32-x64-setup.exe)
- 发布页：[windows-v1.0.2](https://github.com/M9638318/Musicfree/releases/tag/windows-v1.0.2)
- SHA256：`ce6db0540b679433dd310f4202d8c4c95c39f9e8eb58a115088ab9e793bb8d8b`
- 系统要求 Windows 10 / 11 x64。标准安装向导：默认安装到 `C:\Program Files\MusicFree`，创建开始菜单快捷方式，可在「应用和功能」中卸载；桌面快捷方式可选（默认不勾选）；注册音频文件「打开方式」、`.mfeffect` 音效包关联与 `musicfree://` 协议；卸载时保留 `%APPDATA%` 用户数据。
- 说明：该安装包在 Linux 环境交叉构建，尚未在 Windows 实机安装验证；源码、功能说明与本地编译方法见 [`windows-desktop/README.md`](./windows-desktop/README.md)。

### Android 版（arm64-v8a）

目前最新为 `v1.0.9-txt-import`：

- 直接下载：[MusicFree-v1.0.9-txt-import-arm64-v8a.apk](https://github.com/M9638318/Musicfree/releases/download/v1.0.9-txt-import/MusicFree-v1.0.9-txt-import-arm64-v8a.apk)
- 校验文件：[SHA256SUMS.txt](https://github.com/M9638318/Musicfree/releases/download/v1.0.9-txt-import/SHA256SUMS.txt)
- SHA256：`f9af885263dfc87fdc47e647fbdd7f9b6f09dbe2655712445f972fae443c1ebf`

说明：仅提供 arm64-v8a 的 release 包，使用仓库自带 debug.keystore 签名，可覆盖安装此前同签名版本；若系统提示签名冲突，请先卸载旧版再安装。上游原版（含 HarmonyOS 等）请前往 [上游发布页](https://github.com/maotoumao/MusicFree/releases)。

## 问答与反馈

- **本分支的问题、建议与使用求助**：请到 [本仓库提交 Issue](https://github.com/M9638318/Musicfree/issues)，尽量写明软件版本、手机型号与复现步骤；如有错误报告，可从 App 内「关于 → 错误日志」复制并附上（公开前可删去设备标识等个人信息）。
- **上游原版的问题**：请前往 [上游仓库](https://github.com/maotoumao/MusicFree/issues) 反馈，本分支的修改问题不要打扰上游维护者。
- **外部贡献请通过 Issue 提交。只有仓库协作者可以创建 Pull Request**（沿用上游约定）。本仓库沿用上游的 [CONTRIBUTING.md](./CONTRIBUTING.md)，其中上游的本地构建步骤仍写着初始化子模块；本分支已内联原生依赖，构建步骤以下方「从源码构建」为准。
- 具体插件的问题（搜不到、无法播放、账号或 IP 受限等）请联系插件作者，本软件不内置任何音源。
- 通用使用说明与上游社区（仅供参考）：[上游 Q&A](https://musicfree.catcat.work/qa/mobile.html)、[上游 Discussions](https://github.com/maotoumao/MusicFree/discussions)。

## 应用截图

**以下截图来自上游仓库，仅为 UI 样例，使用的是虚构数据的演示插件，软件内部不提供任何音源；本分支 Android 界面与上游基本一致，另有 TXT 导入页面；Windows 桌面版界面沿用上游桌面版，并在侧边栏 / 本地歌单页新增 TXT 歌单导入入口。**

<div align="center">
<table>
<tr>
<td><img src="./.imgs/v1/01-home.jpg" width="240" alt="首页"></td>
<td><img src="./.imgs/v1/02-drawer.jpg" width="240" alt="侧边栏"></td>
<td><img src="./.imgs/v1/03-toplist.jpg" width="240" alt="榜单"></td>
</tr>
<tr>
<td align="center">首页</td><td align="center">侧边栏</td><td align="center">榜单</td>
</tr>
<tr>
<td><img src="./.imgs/v1/04-collection.jpg" width="240" alt="榜单详情"></td>
<td><img src="./.imgs/v1/05-player.jpg" width="240" alt="正在播放"></td>
<td><img src="./.imgs/v1/06-lyrics.jpg" width="240" alt="歌词"></td>
</tr>
<tr>
<td align="center">榜单详情</td><td align="center">正在播放</td><td align="center">歌词</td>
</tr>
<tr>
<td><img src="./.imgs/v1/07-search.jpg" width="240" alt="搜索"></td>
<td><img src="./.imgs/v1/10-local.jpg" width="240" alt="本地音乐"></td>
<td><img src="./.imgs/v1/09-theme.jpg" width="240" alt="外观与主题"></td>
</tr>
<tr>
<td align="center">搜索</td><td align="center">本地音乐</td><td align="center">外观与主题</td>
</tr>
</table>
</div>

榜单与推荐歌单的网格随可用宽度增加列数。横屏或宽而矮的窗口中，可用宽度约 600dp 以上时，歌单 / 专辑 / 榜单详情采用左右分栏，如下图所示。

<p align="center"><img src="./.imgs/v1/11-collection-landscape.jpg" width="720" alt="手机横屏的榜单详情"></p>

## 从源码构建

需要 Node.js 22（≥ 22.22.1）、JDK 17、Android SDK（版本见 `android/build.gradle`）。

本分支已将 TagLib、utfcpp 等原生源码直接内联到仓库中，**不再需要** `git submodule update --init --recursive`。

```bash
npm ci
npm start          # 开发服务器（expo），保持运行
npm run android    # 另开一个终端
```

提交前的检查：`npx tsc --noEmit`、`npm run lint`、`npm run depcruise`、`npx jest`。

### 构建发布 APK（GitHub Actions）

在仓库 Actions 页面手动运行 **Build Android**，选择 `build_type = release`、`abi = arm64-v8a`（只有仓库拥有者可触发）。工作流会使用仓库自带的 `android/app/debug.keystore` 为 release 包签名，无需额外 Secrets；产物以 Artifact 形式上传，长期保留请发布到 Releases。

### Windows 桌面版

源码位于 `windows-desktop/`（基于上游 MusicFreeDesktop，Electron + React + TypeScript）。需要 Node.js 22、pnpm 9 与 Windows 10/11 x64：

```powershell
cd windows-desktop
pnpm install --frozen-lockfile
npx tsc --noEmit -p tsconfig.json
pnpm test
pnpm run lint
$env:NODE_ENV = "production"; pnpm run package
# 安装包（二选一）：
makensis /INPUTCHARSET UTF8 release\build-windows.nsi          # 标准 NSIS 安装向导
# 或安装 Inno Setup 7 后：
& "C:\Program Files (x86)\Inno Setup 7\ISCC.exe" "/DMyAppVersion=1.0.2" "/DMyAppId=E7F1A6D2-5B3C-4F80-9A7E-2C6D4B8F1A90" .\release\build-windows.iss
```

也可以在本仓库 Actions 页面手动运行 **Build Windows Desktop**，或推送 `windows-v*` 标签触发自动构建并发布 Release；Linux 交叉构建方式（本次安装包即由此产出）见 [`windows-desktop/README.md`](./windows-desktop/README.md)。

## 支持这个项目

本仓库是对上游的个人修改版，如果你喜欢 MusicFree 本身，欢迎通过以下方式支持**原作者**（以下均为上游渠道，与本仓库维护者无关）：

1. 给上游仓库 [maotoumao/MusicFree](https://github.com/maotoumao/MusicFree) 点 Star，分享给身边的人；
2. 关注作者公众号「一只猫头猫」或 B 站 [不想睡觉猫头猫](https://space.bilibili.com/12866223) 获取上游最新信息；
3. 关注作者的 [小红书](https://www.xiaohongshu.com/user/profile/5ce6085200000000050213a6)。

如果你用得上本分支的 TXT 歌单导入等功能，欢迎给 [本仓库](https://github.com/M9638318/Musicfree) 点 Star 或提交 Issue 反馈。

## 项目使用约定（沿用上游，请务必遵守）

本项目基于 AGPL 3.0 协议开源，使用此项目时请遵守开源协议。除此外，希望你在使用代码时已经了解以下额外说明：

1. 打包、二次分发 **请保留代码出处**：<https://github.com/maotoumao/MusicFree>（本仓库的修改同样以 AGPL 3.0 发布，请一并保留本仓库出处）；
2. 请不要用于商业用途，合法合规使用代码；
3. 如果开源协议变更，将在上游 GitHub 仓库更新，不另行通知。

> [!CAUTION]
> 小米/华为/vivo 等<ins>应用市场的 MusicFree</ins> 和本软件无关，**是套用本软件名称和 Logo 的广告软件**。App Store、各应用商店或其他平台出现的收费版/破解版也与本仓库无关。

## 更新日志

本分支与上游的变更记录见 [changelog.md](./changelog.md)，各版本安装包与说明见 [Releases](https://github.com/M9638318/Musicfree/releases)。

---

本项目仅供学习参考使用，基于 AGPL 3.0 协议开源；请在符合法律法规的情况下合理使用本项目，禁止用于商业目的使用。本项目基于 [maotoumao/MusicFree](https://github.com/maotoumao/MusicFree) 修改，原始版权归原作者所有。
