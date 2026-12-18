<div align="center">
  <img src="public/icon-192.png" width="92" alt="番映图标">
  <h1>番映 FanYing</h1>
  <p>在浏览器里找番、整理番单、接着看上次没看完的一集。</p>
  <a href="#界面预览">界面预览</a> · <a href="#快速开始">快速开始</a> · <a href="docs/deployment.md">自部署</a> · <a href="https://github.com/mzssbqd/FanYing/releases">下载源码</a> · <a href="docs/project-structure.md">开发导览</a>
</div>

番映是一款可以在本机运行或自行部署的追番和播放工具。一个人用时，打开浏览器就能管理番单、播放本地文件。想在电脑和手机之间切换，可以部署到自己的 HTTPS 站点，登录同一个账号同步观看进度。

## 界面预览

### 电脑端

在「发现」浏览精选作品，点击海报查看详情，或点爱心将作品加入喜欢。

![番映电脑端发现页，展示精选轮播和片单](docs/screenshots/desktop-home.webp)

播放时，把鼠标移到进度条上就能预览画面。右侧弹幕列表中的时间可以直接跳转到对应片段。

![番映电脑端播放器，展示弹幕列表、高能进度条和画面预览](docs/screenshots/desktop-player.webp)

### 手机端

从左到右依次为放送时间表、作品详情和我的番单。点击图片可查看大图。

<p align="center">
  <a href="docs/screenshots/mobile-calendar.webp"><img src="docs/screenshots/mobile-calendar.webp" width="32%" alt="手机端按日期查看放送时间表"></a>
  <a href="docs/screenshots/mobile-detail.webp"><img src="docs/screenshots/mobile-detail.webp" width="32%" alt="手机端查看作品评分、简介和剧集"></a>
  <a href="docs/screenshots/mobile-shelf.webp"><img src="docs/screenshots/mobile-shelf.webp" width="32%" alt="手机端按追番状态和分类筛选番单"></a>
</p>

<details>
<summary>查看手机端首页、倍速调节和播放手势设置</summary>

<p align="center">
  <a href="docs/screenshots/mobile-home.webp"><img src="docs/screenshots/mobile-home.webp" width="32%" alt="手机端首页与底部导航"></a>
  <a href="docs/screenshots/mobile-speed.webp"><img src="docs/screenshots/mobile-speed.webp" width="32%" alt="手机播放器的倍速滑块与弹幕列表"></a>
  <a href="docs/screenshots/mobile-settings.webp"><img src="docs/screenshots/mobile-settings.webp" width="32%" alt="播放与手势设置中的超分辨率、进度条预览和自动连播"></a>
</p>

</details>

截图来自番映 v0.2.0，手机界面使用 Chrome 的移动视口截取。播放画面使用项目插画制作的本地样片和示例弹幕。

## 从找番到续播

- **发现作品**　按放送日查看本周更新，搜索中文名、原名或别名。在作品详情页查看分集、评分、角色和讨论。
- **整理番单**　把作品标为想看、在看、看过或搁置，给喜欢的作品打分、写短评。首页的「继续观看」可以回到上次的分集和时间点。
- **调整播放**　拖动进度条预览画面，选择倍速，加载外挂字幕和弹幕。设备支持时可以开启 Anime4K 超分。配置多个来源后，服务器版会在播放失败时尝试匹配其他来源的同一集。
- **迁移记录**　可以导出 JSON 备份、使用 WebDAV 保存副本，或按需与 Bangumi 同步收藏。合并前先检查预览，保留一份本地备份。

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

番映没有预装视频源，也不提供影片。首页的示例片单和搜索结果用于浏览作品资料。启用规则后，匹配请求会将片名发送到相应来源。请仅使用有权访问的内容。

## 在多台设备上使用

| 使用方式 | 适合的场景 | 数据保存位置 |
| --- | --- | --- |
| 本机运行 | 播放本地文件、整理番单 | 当前浏览器。清理网站数据或更换浏览器前请先导出备份 |
| [自部署 HTTPS 站点](docs/deployment.md) | 手机和电脑接续观看，多个账号分别使用 | 番单、进度、个人资料和屏蔽词按账号保存。视频源、播放偏好与下载留在各设备 |

远程站点需要登录。仅在信任的服务器上填写 WebDAV 凭据。服务器中转会消耗部署者的带宽，直连播放则受来源的跨域策略和浏览器支持的媒体格式限制。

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
- 在线封面、视频、字幕和弹幕归相应权利人所有。第三方服务的可用性和使用条件以各服务提供方为准。
