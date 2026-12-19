<div align="center">
  <img src="public/icon-192.png" width="92" alt="番映图标">
  <h1>番映 FanYing</h1>
  <p>在浏览器里找番、整理番单，接着看上次没看完的一集。</p>
  <a href="#界面预览">界面预览</a> · <a href="#快速开始">快速开始</a> · <a href="#启用-ai-找番">AI 找番</a> · <a href="docs/deployment.md">自部署</a> · <a href="https://github.com/mzssbqd/FanYing/releases">下载源码</a> · <a href="docs/project-structure.md">开发导览</a>
</div>

番映可以在本机运行，也可以部署到自己的 HTTPS 站点，在电脑和手机之间同步观看进度。记得片名时，可以直接搜到想看的那一季。只记得一段剧情时，可以让「小映」帮你找。

**番映不预装视频源，也不提供影片。** 可以直接播放本地文件，或[导入自己的视频源](#播放第一段视频)。普通搜索、每日精选和播放都可以独立使用，AI 找番需要另行启用。

## 界面预览

### 每日精选

「发现」页按北京时间每天更新，轮播当季新番、近期佳作、经典和冷门高分作品。「猜你喜欢」由浏览器根据番单和观看记录挑选。开启无痕模式后，首页暂停使用这些偏好。

![电脑端每日精选、AI 找番入口和片单](docs/screenshots/desktop-home.webp)

### 按片名和季度搜索

搜索「我内心的糟糕念头」，也能找到《我心里危险的东西》。点击季度可切换海报、集数和开播日期，剧场版和短篇列在下方。还可以按类型和年份筛选、按评分排序，或用动画截图识别片名与集数。

![使用别名搜索，切换同一系列的季度并查看关联作品](docs/screenshots/desktop-search.webp)

### 播放与续看

从「继续观看」回到上次的时间点。鼠标移到进度条上可预览画面，点击弹幕列表的时间可跳到对应片段。有下一集时，点击播放键旁的「下一集」或按 `N` 即可切换。

![番映电脑端播放器，展示弹幕列表、高能进度条和画面预览](docs/screenshots/desktop-player.webp)

默认短按 `←` / `→` 快退或快进，长按临时切换倍速，松开恢复原速。手机上可以长按画面变速、横滑定位。播放器支持外挂字幕、弹幕和 Anime4K 超分，超分需要设备支持 WebGL 2。

### 手机端与外观

在首页滑动切换精选，按季度找番，或打开「AI 找番」描述记得的情节。点击图片可查看大图。

<p align="center">
  <a href="docs/screenshots/mobile-home.webp"><img src="docs/screenshots/mobile-home.webp" width="32%" alt="手机端每日精选和片单"></a>
  <a href="docs/screenshots/mobile-search.webp"><img src="docs/screenshots/mobile-search.webp" width="32%" alt="手机端搜索和分季切换"></a>
  <a href="docs/screenshots/mobile-ask.webp"><img src="docs/screenshots/mobile-ask.webp" width="32%" alt="小映的 AI 找番对话与示例问题"></a>
</p>

<details>
<summary>放送时间表、作品详情与我的番单</summary>

按放送日查看本周更新，打开详情查看分集、角色和讨论。把作品标为想看、在看或看过，还可以评分、写短评。下图使用「柔和圆角」和「樱花」主题色。

<p align="center">
  <a href="docs/screenshots/mobile-calendar.webp"><img src="docs/screenshots/mobile-calendar.webp" width="32%" alt="手机端按日期查看放送时间表"></a>
  <a href="docs/screenshots/mobile-detail.webp"><img src="docs/screenshots/mobile-detail.webp" width="32%" alt="手机端查看作品评分、简介和剧集"></a>
  <a href="docs/screenshots/mobile-shelf.webp"><img src="docs/screenshots/mobile-shelf.webp" width="32%" alt="手机端按追番状态和分类筛选番单"></a>
</p>

</details>

<details>
<summary>界面风格、倍速调节与播放手势</summary>

「设置 → 外观与首页」提供经典漫画、柔和圆角、简约直角三种风格和八种主题色。播放器控件也会跟随主题色变化。

<p align="center">
  <a href="docs/screenshots/mobile-appearance.webp"><img src="docs/screenshots/mobile-appearance.webp" width="32%" alt="界面风格与八种主题色"></a>
  <a href="docs/screenshots/mobile-speed.webp"><img src="docs/screenshots/mobile-speed.webp" width="32%" alt="手机播放器的倍速滑块与弹幕列表"></a>
  <a href="docs/screenshots/mobile-settings.webp"><img src="docs/screenshots/mobile-settings.webp" width="32%" alt="播放与手势设置中的超分辨率、进度条预览和自动连播"></a>
</p>

</details>

截图来自番映 v0.3.0，已启用可选的 AI 入口。手机界面使用 Chrome 移动视口截取，播放器展示本地样片和示例弹幕。

## 快速开始

准备 [Node.js 24](https://nodejs.org/) 和 Git，在终端运行以下命令。

```sh
git clone https://github.com/mzssbqd/FanYing.git
cd FanYing
npm ci
npm run build
npm start
```

打开 [http://127.0.0.1:4173](http://127.0.0.1:4173)。本机服务默认只接受这台电脑的连接。下次启动只需要在项目目录执行 `npm start`。

### 播放第一段视频

1. 在「打开视频」选择本地文件，或输入有权访问的媒体地址。本地文件由浏览器直接读取。
2. 需要按片名匹配分集时，进入「设置 → 视频源」导入可信规则，再从作品详情页点击「播放」。可在「选集」中切换来源。
3. 想先试用规则功能，可以导入 [MDN 公开视频示例](test/fixtures/mdn-video.json)，在「打开视频」搜索 `multiple-video-formats`。

匹配分集时，番映会把片名发送给已启用的来源。配置多个来源后，服务器版会在播放失败时尝试匹配其他来源的同一集。请仅使用有权访问的内容。

## 启用 AI 找番

首页的「AI 找番」可以单独对话。例如输入「女孩躲在纸箱里弹吉他，是哪部番？」，找到作品后继续问「有类似的番吗？」。在搜索框打开 AI 开关，回答会出现在普通搜索结果上方，可以继续追问或收起。

本机完成[快速开始](#快速开始)中的构建后，先停止正在运行的网页服务。在项目目录打开两个终端，分别运行以下命令。自部署用户请按[服务器 AI 配置](docs/deployment.md#启用-ai-找番)启动。

```sh
# 终端一
npm run ai

# 终端二（macOS 或 Linux）
KAZUMI_AI=1 npm start
```

Windows PowerShell 用户在第二个终端依次运行 `$env:KAZUMI_AI = "1"` 和 `npm start`。

打开「设置 → AI 设置」，填写公网 HTTPS API 地址、API Key 和模型名称。服务需兼容 OpenAI Chat Completions，模型需支持工具调用和 JSON 输出。**测试连接和对话可能产生费用。** 测试通过后点击「保存设置」。

提问时，所选模型服务会收到本次问题、最近三轮对话和检索到的公开作品资料。番映不会自动附上观看记录或视频源。本机版只在网页服务内存中保留配置，重启后需重新填写。服务器版按账号加密保存配置。

## 在多台设备上使用

| 使用方式 | 适合的场景 | 数据保存位置 |
| --- | --- | --- |
| 本机运行 | 播放本地文件、整理番单 | 当前浏览器。清理网站数据或更换浏览器前请先导出备份 |
| [自部署 HTTPS 站点](docs/deployment.md) | 手机和电脑接续观看，多个账号分别使用 | 番单、进度、个人资料和屏蔽词按账号保存。视频源、播放偏好与下载留在各设备 |

可以导出 JSON 备份、使用 WebDAV 保存副本，或与 Bangumi 同步收藏。合并前先检查预览，保留一份本地备份。仅在信任的服务器上填写 WebDAV 凭据。

远程站点需要登录。服务器中转会消耗部署者的带宽，直连播放受来源的跨域策略和浏览器支持的媒体格式限制。

## 开发与测试

前端使用 React、TypeScript 和 Vite，服务端使用 Node.js。页面从 [src/main.tsx](src/main.tsx) 启动，本机接口从 [server/index.ts](server/index.ts) 进入。模块分工、启动流程和测试依赖见[项目结构](docs/project-structure.md)。

```sh
npm run dev           # 在本机开发
npm run check         # TypeScript 类型检查
npm test              # 单元测试和接口测试
npm run build:server  # 打包带账号功能的服务端和网页
```

反馈问题时请附上版本号、浏览器、复现步骤和预期结果。请先移除日志中的账号、令牌、带签名的播放地址及个人记录。

## 来源与许可

番映基于 [Kazumi](https://github.com/Predidit/Kazumi) 开发，采用 [GPL-3.0](LICENSE)。mzssbqd 于 2026 年 12 月 18 日发布 Web 改编版，新增浏览器界面、播放控制、自部署登录与账号同步。

- [Anime4K](https://github.com/bloc97/Anime4K) 着色器和 [KazumiRules](https://github.com/Predidit/KazumiRules) 规则相关许可见 [Anime4K MIT](assets/shaders/LICENSE) 和 [KazumiRules MIT](public/kazumi-rules-license.txt)。标题字体为 [Noto Serif SC](public/fonts/OFL.txt) 子集。
- 作品资料由 [Bangumi](https://bgm.tv/) 等提供。平台和分集索引由 [bangumi-data](https://github.com/bangumi-data/bangumi-data) 与 [@wan0ge/bangumi-data](https://www.npmjs.com/package/@wan0ge/bangumi-data) 筛选、整理生成，遵循 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。
- 每日精选使用 [BangumiExtLinker](https://github.com/Rhilip/BangumiExtLinker) 的条目映射（CC BY 4.0）和 [TVmaze](https://www.tvmaze.com/api) 的图片元数据（CC BY-SA）。横图索引按 Bangumi 编号筛选整理。
- 在线封面、剧照、视频、字幕和弹幕归相应权利人所有。第三方服务的可用性和使用条件以各服务提供方为准。
