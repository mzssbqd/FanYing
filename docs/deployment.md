# 部署带账号的番映

这套配置适用于有域名的 Linux 主机。准备 Node.js 24、Docker Compose 和支持 `basic_auth` 的 Caddy 2。应用通过 Unix 套接字与 Caddy 通信，只有 Caddy 接收外部 HTTPS 连接。请先把域名解析到主机并准备好证书或自动签发条件。

## 构建与目录

在仓库根目录执行以下命令。

```sh
npm ci
npm run build:server
cp .env.example .env
```

将终端输出的 `.local/server-*` 目录整体复制到服务器独立的版本目录。把同一版本的 `compose.server.yaml` 和填写好的 `.env` 放在服务器同一目录，另将 `login.caddy` 交给 Caddy 管理。已有配置时请保留原文件。

| 变量 | 填写内容 |
| --- | --- |
| `KAZUMI_PUBLIC_ORIGIN` | 对外 HTTPS 地址，如 `https://player.example.org`，不带路径 |
| `KAZUMI_RELEASE` | 构建目录的宿主机绝对路径，内部应直接包含 `dist/` 和 `server/` |
| `KAZUMI_RUN_DIR` | 应用和 Caddy 共用的私有套接字目录 |
| `KAZUMI_PROFILE_DIR` | 独立的持久化资料目录，放在构建目录之外 |

提前创建后两个目录，属主和组为 `62087:62087`，权限为 `0700`。容器以此身份运行。Caddy 也需要能在套接字目录内创建和访问文件，例如让网关进程使用相同的 UID。账号文件和证书只挂给网关。不要在不同用户间共享资料目录或开放套接字权限。

## 账号与 HTTPS 入口

用 `caddy hash-password` 交互式生成密码散列。单独创建网关可读的账号文件，每行填写一个用户名、一个空格和对应的散列值。每位使用者分配独立账号，同名登录会共享资料。

在 Caddy 进程环境中设置 `KAZUMI_ACCOUNTS` 指向账号文件，`KAZUMI_GATE_DIR` 指向网关看到的套接字目录。它与宿主机的 `KAZUMI_RUN_DIR` 对应同一目录。以下示例假设模板位于 `/etc/caddy/login.caddy`。

```caddyfile
import /etc/caddy/login.caddy

player.example.org {
    import kazumi_login
}
```

将域名替换为实际域名，验证并加载 Caddy 配置。确认网关已创建 `verify.sock`，在 Compose 文件旁执行以下命令。

```sh
docker compose -f compose.server.yaml up -d --wait web
```

用无痕窗口打开站点，确认匿名访问首页会进入登录页，未登录请求 `/api/profile` 返回 401。登录后收藏一部作品，在另一台设备用同一账号确认同步。退出后再换账号检查资料隔离。

## 启用 AI 找番

基础部署默认关闭 AI。要启用它，将同一版本的 [compose.ai.yaml](../compose.ai.yaml) 放在 `compose.server.yaml` 旁，确认构建目录包含 `ai/service.mjs`，并使用同一版本的 `login.caddy` 转发 `/api/ask`。

在服务器的 `.env` 中增加两个变量，限制该文件仅管理员可读。

| 变量 | 填写内容 |
| --- | --- |
| `KAZUMI_AI_DIR` | 用于检索服务套接字的独立空目录绝对路径。属主和组为 `62087:62087`，权限为 `0700`，与网关及资料目录分开 |
| `KAZUMI_AI_SECRET` | 用 `openssl rand -hex 32` 生成的独立加密密钥。请单独备份并在升级时保留，丢失后无法解密已保存的模型配置 |

启动以下两个服务。重建网页服务会使现有会话退出。

```sh
docker compose -f compose.server.yaml -f compose.ai.yaml up -d --wait web ask
```

登录后，每位用户在「设置 → AI 设置」中填写自己的模型地址、API Key 和模型名称。模型配置按账号加密保存在资料目录的 `ai-keys/` 下。费用和对话数据的使用范围见 [AI 找番说明](../README.md#启用-ai-找番)。

## 数据与升级

- 不要设置绕过网关直接访问应用的路径。关闭请求体日志，避免记录 Cookie、Authorization 和 WebDAV 凭据。账号目录和备份按个人数据保护。
- 首页每日精选默认使用 TVmaze。可在服务端环境中分别设置 `TMDB_READ_TOKEN` 和 `FANART_API_KEY`，增加高清横图来源。部署前请核对图库使用条件，密钥仅放在服务器上。
- 使用弹弹play 在线弹幕时填写自己的 `DANDANAPI_APPID` 和 `DANDANAPI_KEY`，也可直接导入本地弹幕。
- 升级前备份资料目录并保留上一版构建。更新 `KAZUMI_RELEASE`、Compose 和网关模板后重新启动。回退时恢复上一版配套文件。任何时刻只运行一个写入资料目录的应用实例。重启后需重新登录。
