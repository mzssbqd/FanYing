# 项目结构

```text
FanYing/
├── package.json、package-lock.json    运行命令与锁定的依赖
├── index.html、vite.config.ts         网页入口、构建模式、静态资源与离线清单
├── src/
│   ├── main.tsx、server-main.ts       应用框架与账号版启动入口
│   ├── data/                          作品模型、浏览器存储、账号与备份合并
│   ├── ui/                            发现、搜索、详情、番单、个人中心和设置
│   ├── rules/                         规则导入校验、匹配和分集解析
│   ├── player/                        播放、换源、弹幕、字幕、投屏与缓存
│   └── sw.js                          离线资源与媒体范围请求
├── server/
│   ├── index.ts、hosting.ts           网页服务、接口分发与请求来源检查
│   ├── login.ts、profile-api.ts       登录会话与账号资料接口
│   ├── profiles.ts                    账号隔离、持久化与恢复点
│   ├── metadata.ts、network.ts         作品资料、请求校验与 WebDAV
│   └── media.ts、danmaku.ts           媒体中转与弹幕查询
├── assets/shaders/、public/           着色器、图标、字体和许可
├── scripts/                           服务端打包和分集索引生成
├── compose.server.yaml、login.caddy   容器与 HTTPS 网关模板
├── test/                              单元测试、示例规则与浏览器回归
└── docs/                              部署和开发说明
```

本机版由 `server/index.ts` 提供 `dist/` 与 API。账号版由 `server/login.ts` 启动登录和业务服务，`src/server-main.ts` 确认会话并加载资料后进入主界面。两种模式共用 `src/ui/pages.tsx` 的路由。作品和播放记录的类型见 `src/data/model.ts`，存储入口在 `store.ts`，数据合并在 `sync.ts`。

播放请求从 `src/player/watch.tsx` 进入，`src/rules/extract.ts` 查找匹配分集，`src/player/failover.ts` 核对候选来源。`stage.tsx` 负责画面和交互，`playback.ts` 管理媒体加载。

## 浏览器回归

先按[快速开始](../README.md#快速开始)安装依赖。浏览器测试使用本机回环服务、临时目录和模拟数据，需准备 FFmpeg 与 OpenSSL。

```sh
npx playwright install chromium webkit
npm run test:browser
```

登录回归还需安装 Caddy 2。执行 `npm run build:server` 后，将下面的路径替换为终端实际输出的目录。

```sh
npm run test:login -- .local/server-XXXXXX
```
