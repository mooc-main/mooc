# AGENTS.md — `web/`（学员端 Next.js）

覆盖范围：`web/**`。全局规则见仓库根 `AGENTS.md`。

## 定位与边界

- 职责：学员端 SSR + 移动端页面 + Next.js API 路由（含 AI 学习代理）+ 直播间观众端。
- 框架：Next.js 15.5.9 App Router，`src/` 目录模式。开发 `PORT=3001`，生产 `next start --port 3008`。
- 依赖：`@mooc/db-shared`、`@mooc/live-service`、**`@mooc/ai-ui`（已接入）**。

## 必须遵守（局部红线）

1. **路由组决定端**：`(content-page)/` 是桌面布局，`(mobile-page)/` 是移动布局。新页面放错组会拿错布局——这是纯目录约定，没有编译期保护。
2. **前后端 API 双通道（现状，非设计目标）**：`web/src/app/api/**` 部分路由**直接用 `@mooc/db-shared` 的 Mongoose 模型读写数据库，绕过 Express**。改数据模型时 `server/` 与 `web/src/app/api/` 两处都要查。
3. **AI 学习走代理，不直连**：浏览器 → `/api/ai-learn/*` → `AGENTS_API_URL`。`AGENTS_API_URL` 与 `INTERNAL_API_SECRET` 必须同时配好，缺一即 500；转发时注入 `userId` 头。详见 `docs/architecture/ai-learn.md`。
4. **`reactStrictMode: false`**（`web/next.config.ts`）：不要指望 dev 下 effect 双调用，也不要为了"修双渲染"把它打开——会影响直播/媒体逻辑。
5. **`transpilePackages: ['@mooc/ai-ui']` 不可移除**，且全局样式需 `@import '@mooc/ai-ui/styles/theme.css'` + Tailwind `@source` 扫描 ai-ui 源码，否则组件类名会被 purge 掉（表现为样式莫名丢失）。
6. **`middleware.ts` matcher 覆盖 `/api/auth/user`、`/api/auth/logout`、`/api/ai-learn/:path*`**，在其中做 CORS + JWT 校验。新增需鉴权的 API 路由要同步 matcher，否则绕过校验。matcher 之外的路由**不经过这里**。
7. **`aws4` 被 webpack 特殊处理**（server 端 external，client 端 fallback:false）。动 `next.config.ts` 的 webpack 段不要删掉它，否则 mongoose/依赖链会打崩客户端 bundle。
8. **远程图片只允许** `picsum.photos` / `fastly.picsum.photos`（`images.remotePatterns`）。加新域名属配置变更。
9. ESM 惯例：内部 import 带 `.ts` 后缀。

## 常用命令

| 命令 | 说明 |
|---|---|
| `pnpm web:dev` | `next dev`（带 `--inspect`），PORT=3001 |
| `pnpm web:build` / `pnpm web:start` | 构建 / 运行（3008） |
| `pnpm web:lint` | `eslint .` |

环境变量（代码中实际读取）：`NEXT_PUBLIC_API_HOST`、`NEXT_PUBLIC_SOCKETIO_HOST`、`NEXT_PUBLIC_AI_LEARN_API`、`AGENTS_API_URL`、`INTERNAL_API_SECRET`、`NODE_SERVER_API_HOST`、`PRIVATE_KEY_PATH`、`PUBLIC_KEY_PATH`。
> ⚠️ 未确认：无 `.env.example`，各变量的期望取值/默认值未在任何文件中声明。

## 本目录文档指针

- AI 学习链路（本目录是入口） → `docs/architecture/ai-learn.md`
- 认证现状 → `docs/architecture/auth.md`
- 直播观众端 → `docs/architecture/live.md`
- Next API 路由清单 → `docs/contracts/http-api.md`
- `@mooc/ai-ui` 可用组件 → `docs/contracts/shared-types.md`、`packages/ai-ui/AGENTS.md`
