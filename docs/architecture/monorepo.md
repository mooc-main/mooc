# 架构：Monorepo 结构与包边界

> 类型：**architecture / 现状**。最后核对：2026-12-02（依据 `pnpm-workspace.yaml` 与各 `package.json`）。
> 为什么共享包走源码入口 → `docs/notes/0001-source-first-package-consumption.md`。
> 运行时/端口/数据流 → `docs/architecture/runtime.md`。

## 工作区声明

`pnpm-workspace.yaml`：

```yaml
packages:
  - console
  - server
  - web
  - 'packages/*'
onlyBuiltDependencies:
  - mediasoup
```

`onlyBuiltDependencies` 是**必需项**：mediasoup 安装时需要跑 node-gyp 编译 worker，pnpm 10 默认拦截构建脚本，删掉它会导致 `pnpm install` 后 server 起不来。

## 包清单与依赖（生成区）

下列两区由 `scripts/docs-check.mjs` 依据真实 `package.json` 生成，**禁止手工编辑**（手改会被判 error）。
重新生成：`node scripts/docs-check.mjs --fix`。

<!-- BEGIN GENERATED: packages -->
| 目录 | 包名 | 版本 | private | 依赖的 workspace 包 | 被谁依赖 |
|---|---|---|---|---|---|
| `console` | `console` | 1.0.0 | no | `@mooc/live-service` | — |
| `packages/ai-ui` | `@mooc/ai-ui` | 0.1.0 | no | — | `web` |
| `packages/db-shared` | `@mooc/db-shared` | 1.0.0 | no | — | `server` `web` |
| `packages/live-service` | `@mooc/live-service` | 1.0.0 | no | — | `console` `web` |
| `server` | `server` | 1.0.0 | no | `@mooc/db-shared` | — |
| `web` | `web` | 1.0.0 | no | `@mooc/ai-ui` `@mooc/db-shared` `@mooc/live-service` | — |
<!-- END GENERATED: packages -->

<!-- BEGIN GENERATED: graph -->
```text
@mooc/ai-ui:        -> （无内部依赖）
@mooc/db-shared:    -> （无内部依赖）
@mooc/live-service: -> （无内部依赖）
console:            -> @mooc/live-service
server:             -> @mooc/db-shared
web:                -> @mooc/ai-ui, @mooc/db-shared, @mooc/live-service
```
<!-- END GENERATED: graph -->

## 职责边界（谁是权威）

| 目录 | 职责 | **禁止**越界的事 |
|---|---|---|
| `server/` | 唯一的业务后端：REST + Socket.IO 信令 + mediasoup SFU + HLS 旁路 | 不写浏览器代码；不直连 `agents/` 的 PG |
| `web/` | 学员端（桌面 + 移动）Next.js 15 App Router + BFF API 路由 | 不自己实现直播逻辑（用 `@mooc/live-service`） |
| `console/` | 管理端 SPA（Vite + React 19 + antd 5） | 不新增后端接口；推流逻辑走 `@mooc/live-service` |
| `packages/db-shared/` | Mongoose 模型 + Mongo 连接 + Redis 单例 + logger，被 server 与 web 共用 | 不放业务路由；不引 HTTP 框架 |
| `packages/live-service/` | 浏览器侧直播 SDK（三层 hook + WS 信封） | 不含 Node 端代码；不硬编码服务地址 |
| `packages/ai-ui/` | 共享 React 组件库（当前只有 `ChatBox`） | 不引运行时依赖；不深路径导入 |
| `agents/` | AI 学习后端（FastAPI + LangGraph + PostgreSQL） | **不在 pnpm workspace 内**，独立 uv 项目，必须进目录运行 |

## 已知结构事实与不一致

1. **`server` 依赖 `mediasoup-client`**（`server/package.json`）：client 是浏览器侧库，服务端只需要 `mediasoup`。属冗余依赖，未清理；清理属 T3。
2. **`console` 未依赖 `@mooc/db-shared`**，其类型是本地手写副本（见 `docs/contracts/shared-types.md` 的重复定义清单）。
3. **`web` 同时依赖 `@mooc/db-shared` 与 `express`/`mediasoup`**：Next API 路由直接 `connectDB` 操作 Mongoose，绕过 Express 后端（双通道现状，见 `docs/architecture/runtime.md` §数据通路）。
4. **全仓库所有 `package.json` 都没有 `engines` 字段**，Node 版本只写在 `README.md`（v20.18.3）与本机实际（v24.x）两处且不一致。
   > ⚠️ 未确认：以哪个为准需用户拍板。定案前不要凭版本写代码特性。
5. **`agents/` 缺 `prompts/` 目录**：3 处 `from prompts.loader import load_prompt`，但 `agents/prompts/` 在本检出不存在，且被根 `.gitignore` 的 `**/prompts/**` 排除。
   > ⚠️ 未确认：提示词正文与 `loader.py` 只能在用户本地环境（`be-agents/prompts/`，未跟踪）看到，仓库内无法核实。
6. **`be-agents/`（未跟踪）与 `openspec/`（空目录，未跟踪）**：仓库根存在这两个不在 workspace、不在 git 里的目录，`be-agents/` 是 `agents/` 的同构副本骨架（仅 `.env`/`logs`/`prompts` 有内容）。
   > ⚠️ 未确认：用途与是否保留需用户说明。本套文档**不覆盖**这两个目录，也不要往里写文档。
7. **无 CI**：`.github/` 不存在，唯一的自动化是 `.husky/pre-commit` → `pnpm lint-staged`（详见 `docs/guides/git.md`）。

## 新增 / 删除一个包要动哪些地方（T3 清单）

1. 建目录 + `package.json`（源码入口，见 note 0001）。
2. `pnpm-workspace.yaml`（若在 `packages/` 之外）。
3. 该目录的 `AGENTS.md`（局部规则 + 文档指针）。
4. 消费方：`web/next.config.ts` 的 `transpilePackages`、`docs/contracts/shared-types.md`。
5. 根 `package.json` 的 `scripts`（dev/build/lint 入口）与 `lint-staged` 映射。
6. `node scripts/docs-check.mjs --fix` 重算本页生成区。
7. `docs/INDEX.md` 增加索引行。
