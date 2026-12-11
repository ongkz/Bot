# Koishi QQ 官方机器人 × New API 插件集（通用多站版）

本项目面向 **QQ 官方机器人** 与 **new-api** 站点，包含两个配套 Koishi 插件，支持在**单个 Koishi 容器**内同时挂载多个 QQ 官方机器人并对接多个独立 new-api 站点（数据、凭据、管理员、铺子与 AI 完全隔离）。

## 目录结构

| 插件目录 | 说明 |
| :--- | :--- |
| `koishi-plugin-adapter-qq` | 定制版 `@satorijs/adapter-qq`（已预打包 `lib/index.cjs`，零运行时外部依赖）：支持群撤回、禁言（新增/延长/解禁/全员禁言）、踢人、多机器人共用 Webhook 路径按 `X-Bot-Appid` 分发、`GROUP_AT_MESSAGE_CREATE` 与 `GROUP_MESSAGE_CREATE` 抢跑合并、引用消息与入群欢迎事件修复。 |
| `koishi-plugin-newapi-query` | 纯 JS 插件：支持账号绑定、余额/用量/模型状态/模型价格/排行榜高清卡片（Puppeteer 渲染，失败自动降级安全纯文本）、报错排查库、充值铺子二维码卡片、多模态 AI 智能兜底问答（OpenAI / Responses / Gemini / Anthropic）、违禁词自动撤回/禁言、群管指令（禁言/解禁/全员禁言/踢人）与单容器多机器人多站点路由。 |

---

## 一、在其他 Koishi 实例上部署

### 1. 拉取代码

```bash
git clone https://github.com/ongkz/Bot.git /opt/bot
```

> **关键防坑**：切勿在 `koishi-plugin-adapter-qq` 目录内保留 `node_modules`（`lib/index.cjs` 已预打包，运行时无外部依赖）。如果其中存在 `node_modules`，Node.js 会加载重复的 `@satorijs/core` 导致适配器单例失效、无法正常启动。

### 2. 方式 A：Docker 版 Koishi（推荐，`koishijs/koishi:latest`）

1. **在 `docker-compose.yml` 中挂载两个插件目录**：

   ```yaml
   services:
     koishi:
       image: koishijs/koishi:latest
       volumes:
         - ./koishi:/koishi
         - /opt/bot/koishi-plugin-adapter-qq:/koishi/plugins/koishi-plugin-adapter-qq
         - /opt/bot/koishi-plugin-newapi-query:/koishi/plugins/koishi-plugin-newapi-query
   ```

2. **编辑 Koishi 数据目录下的 `package.json`（宿主机 `./koishi/package.json`）**：
   - 如果此前在插件市场装过官方版 `@koishijs/plugin-adapter-qq` 或其他 `adapter-qq`，**先移除旧条目**避免命名冲突。
   - 在 `dependencies` 中加入：

     ```json
     "koishi-plugin-adapter-qq": "portal:./plugins/koishi-plugin-adapter-qq",
     "koishi-plugin-newapi-query": "portal:./plugins/koishi-plugin-newapi-query"
     ```

3. **安装链接并重启容器**（`yarn install` 会自动安装 `newapi-query` 所需的 `pngjs`、`qrcode`、`utif`）：

   ```bash
   docker compose up -d
   docker exec koishi yarn install
   docker restart koishi
   ```

4. **验证适配器单例挂载是否正常**：

   ```bash
   docker exec koishi node -e 'const core=require("@satorijs/core"), qq=require("koishi-plugin-adapter-qq"); console.log("singleton ok:", Object.getPrototypeOf(qq.QQBot.prototype) === core.Bot.prototype)'
   ```

   输出 `singleton ok: true` 即表示挂载成功。

### 3. 方式 B：非 Docker 版 Koishi（本地 Node / npm / pnpm / Yarn）

1. 仅为 `koishi-plugin-newapi-query` 安装纯运行依赖（**不要**在 `koishi-plugin-adapter-qq` 中执行 `npm install`）：

   ```bash
   npm --prefix /opt/bot/koishi-plugin-newapi-query install --omit=dev
   ```

2. 在 Koishi 项目根目录 `package.json` 的 `dependencies` 中加入（Yarn 4 使用 `portal:`，npm/pnpm 使用 `file:`）：

   ```json
   "koishi-plugin-adapter-qq": "file:/opt/bot/koishi-plugin-adapter-qq",
   "koishi-plugin-newapi-query": "file:/opt/bot/koishi-plugin-newapi-query"
   ```

3. 移除可能冲突的旧版 `@koishijs/plugin-adapter-qq`，执行 `yarn install`（或 `npm install` / `pnpm install`）并重启 Koishi。

---

## 二、Koishi 网页端配置说明

### 1. 基础依赖插件
- **必装**：数据库插件（如 `database-sqlite`），用于存储账号绑定（`newapi_binding`）和群成员 OpenID 增量缓存（`newapi_group_member`）。
- **推荐**：`puppeteer` 插件，用于渲染余额、模型状态、定价、排行榜及充值二维码高清卡片；未安装时会自动降级为脱敏纯文本。

### 2. 配置 `adapter-qq`（有几个机器人就建几个实例）
在 Koishi 网页端「插件配置」中添加 `adapter-qq`：
- `id`：QQ 开放平台机器人 **AppID**
- `secret`：机器人 **AppSecret**
- `type`：`public`（公域机器人）
- `protocol`：`webhook`
- `path`：`/qq`（多个 `adapter-qq` 实例可共用 `/qq`，插件会按请求头 `X-Bot-Appid` 自动分发并各自验签；也可分别设置 `/qq1`、`/qq2`）

### 3. 配置 `newapi-query`（全局只开 1 个实例）

`adapter-qq` 与 `newapi-query` 通过 **QQ 机器人 AppID** 一一对应，不会串消息、串站点或串数据：

- **默认站点（站点 1）**：在插件页上方填写站点 1 的 `baseUrl`、管理员鉴权（推荐只读 PAT）、卡片主题、充值铺子、群管及 AI 配置。
- **按站点切换独立卡片主题（12 套高差异化风格）**：
  - 支持在默认站点与每个 `extraSites` 站点分别选择 `cardTheme`（额外站点默认 `auto`，按站点自动分配非默认风格免撞脸），并支持可选 `cardAccentColor`（HEX 主色覆盖）与 `cardFooterNote`（自定义页脚文案）。
  - 内置 12 套风格：`classic`（清透蓝白）、`terminal`（极客黑绿终端）、`editorial`（书卷宋韵报刊）、`brutal`（新粗野波普）、`midnight`（深海曜石暗屏）、`swiss`（瑞士国际网格）、`forest`（翠岭墨绿横幅）、`sunset`（落日绯橙暖阳）、`receipt`（便利店热敏小票）、`sakura`（樱雾紫霞玻璃）、`blueprint`（CAD 工程蓝图）、`avionics`（航电琥珀黑金），覆盖明暗基底、字体（无衬线/宋体/等宽/凝缩体）、顶栏结构、边框阴影、状态条与页脚话术差异。
- **单容器多站点（第 2、3... 个站点）**：在页面底部「**多机器人 / 多站点路由（单容器多站）**」中配置：
  - `defaultBotIds`：填写站点 1 绑定的机器人 AppID 列表（如 `["102000001"]`；留空则默认兜底所有未命中 `extraSites` 的机器人）。
  - `extraSites`：点击「添加一项」为每个额外站点填写：
    - `siteId`：站点数据隔离标识（如 `site2`，留空则自动生成）
    - `botIds`：该站点对应的 QQ 机器人 AppID 列表（与 `adapter-qq` 的 `id` 一致）
    - `baseUrl` / 鉴权（`pat` / `password` / `legacy_token`） / `adminUserIds` / `shopUrl` / `aiEnabled` 等独立配置

**隔离保障**：
1. **Webhook 入口隔离**：共用 `/qq` 时仅匹配 `X-Bot-Appid` 的 `QQBot` 实例验签并生成 `session`，回复原路返回。
2. **站点运行时与凭据隔离**：`extraSites` 拥有独立的 `NewApiClient`、`AiAssistant`、管理员名单、铺子与缓存；未填写的密钥/铺子/AI **不会**回退借用站点 1。
3. **数据库按 `siteId` 隔离**：`newapi_binding` 与 `newapi_group_member` 均按 `siteId` 隔离，不同站点间同名/同 ID 用户互不影响。

---

## 三、公网反代与 QQ 开放平台配置

### 1. HTTPS 反向代理
将公网 HTTPS 地址（例如 `https://bot.example.com/qq`）反向代理到 Koishi 监听端口（默认 `http://127.0.0.1:5140/qq`）。

### 2. QQ 开放平台后台（`q.qq.com`）
1. **开发设置 → IP 白名单**：填入部署 Koishi 的服务器公网出口 IP。
2. **回调配置**：填入 `https://bot.example.com/qq` 并完成校验。
3. **事件订阅**：
   - **强烈建议同时勾选 `GROUP_AT_MESSAGE_CREATE` 和 `GROUP_MESSAGE_CREATE`**：
     - `GROUP_MESSAGE_CREATE`（全量群消息）携带完整的 `mentions`（被 `@` 成员的 `member_openid` / 昵称）、`author.member_role` 与引用消息 `msg_elements`，可支持违禁词自动撤回及 `@机器人 禁言 @某人 10m` 直接识别 OpenID。
     - 保留 `GROUP_AT_MESSAGE_CREATE` 可在尚未开启全量消息的群聊中作为兜底，确保普通 `@机器人` 查询不失灵。
     - 本仓库定制版 `adapter-qq` 已解决两事件同时开启时的抢跑丢失问题，优先保留富事件且不会重复回复。
   - 按需勾选：`C2C_MESSAGE_CREATE`（单聊）、`GROUP_ADD_ROBOT` / `FRIEND_ADD`（自动欢迎）、`GROUP_MEMBER_ADD` / `GROUP_MEMBER_REMOVE`（新成员欢迎与退群缓存清理）。

### 3. 手机 QQ 群内设置
1. 将机器人设为对应 QQ 群的 **管理员**。
2. 进入该群的 **群设置 → 机器人设置**：
   - 将「机器人可获取的群聊消息范围」修改为 **获取群内全部消息**（配合 `GROUP_MESSAGE_CREATE` 生效）。
   - 打开撤回、禁言、移出群成员等相关管理权限开关。

### 4. 部署验收
1. 在群内发送 `@机器人 我的ID`：核对返回的 `机器人 ID（AppID）` 与 `当前路由站点` 是否与配置一致。
2. 发送 `@机器人 菜单`、`@机器人 模型状态`、`@机器人 余额` 测试查询与卡片渲染。
3. 管理员发送 `@机器人 禁言 @测试号 1m` 或长按回复某条消息发 `@机器人 禁言 1m`，验证群管 OpenID 自动识别与执行正常。

---

## 四、常用指令速查

- **用户指令**：`菜单`、`绑定 <用户名/ID>`、`解绑`、`余额`、`用量 [今日|7天|30天]`、`充值`、`模型状态 [关键词/黑话] [1h|6h|12h|24h]`、`价格 [关键词/按次/按量]`、`排行 [今日|本周|本月|今年]`、`报错 [错误码/关键词]`、`新对话`、`我的ID`
- **机器人管理员指令**：`查用户 <用户名/ID>`、`强制解绑 <用户名/ID>`
- **群管指令（机器人管理员及 QQ 群主/群管）**：`禁言 <@成员/回复消息/OpenID> [时长]`、`解禁 <@成员/回复消息/OpenID>`、`全员禁言 [开|关]`、`踢人 <@成员/回复消息/OpenID>`

---

## 五、更新与二次开发注意事项

1. **Docker 宿主机更新权限**：`koishijs/koishi` 容器每次启动会执行 `chown -R root:root /koishi`，导致宿主机挂载目录属主变为 `root`。更新前如遇权限报错，先恢复目录属主再拉取并重启：
   ```bash
   sudo chown -R $(whoami):$(whoami) /opt/bot
   git -C /opt/bot pull
   docker restart koishi
   ```
2. **修改 `koishi-plugin-adapter-qq` 源码后重新构建**：
   ```bash
   npm --prefix /opt/bot/koishi-plugin-adapter-qq install
   npm --prefix /opt/bot/koishi-plugin-adapter-qq run build
   npm --prefix /opt/bot/koishi-plugin-adapter-qq test
   rm -rf /opt/bot/koishi-plugin-adapter-qq/node_modules
   ```
   构建完成后务必立即删除 `koishi-plugin-adapter-qq/node_modules` 再重启 Koishi。
