---
name: mooc-contract-audit
description: 改完接口后核对 docs/contracts 三份契约文档是否与源码一致。当改动 server/src/routers/**、web/src/app/api/**、agents/router/**、packages/*/src/index.ts、Socket.IO 事件名、SSE 的 SSEType 载荷、或用户问「接口文档对不对 / 契约漏了什么」时使用。不触发：没动任何对外边界的纯内部改动、纯样式文案、只读代码回答问题。
metadata:
  short-description: 契约文档与源码一致性审计
---

# 契约审计

原则：`docs/contracts/**` 只描述**代码此刻的真实形状**，不写愿望。每条都要能指到一个存在的文件。

## 三份契约各查什么

| 文件 | 权威来源 | 核对方式 |
|---|---|---|
| `docs/contracts/http-api.md` | `server/src/routers/index.ts`、`web/src/app/api/**/route.ts`、`agents/router/**` | 逐条路由比对：方法 + 路径 + 处理函数文件存在 + 鉴权级 |
| `docs/contracts/events.md` | `packages/live-service/src/**`、`server/src/servers/websocket/**`、`agents/services/schemas/public.py` | 事件名精确字符串匹配；SSE 枚举逐个确认**是否真的会发射** |
| `docs/contracts/shared-types.md` | 各 `packages/*/src/index.ts` | barrel 导出符号集合 diff |

具体命令见 `references/audit-recipes.md`。

## 流程

1. 先跑 `git diff --name-only HEAD`，判断命中哪几份契约。
2. 按上表用 grep/读文件取**源码事实**，不要凭记忆写。
3. 列差异清单，分三类处理：
   - **文档落后于代码** → Agent 直接改文档（事实性维护）。
   - **代码与文档意图冲突，且是本次改动造成的对外行为变化** → 先问用户，别擅自改文档掩盖。
   - **文档写了代码里不存在的东西** → 删除该条（这是臆造，最危险的一类）。
4. `pnpm docs:check`，然后按根 `AGENTS.md` §5 格式汇报「契约差异清单」。

## 已知的坑（改这三份文档时必看）

- `SSEType` 声明 7 个值，但 `TOKEN` 全仓库从未 yield → 别把它写成可用事件。
- `CourseEnrollment` / `CourseEnrollmentStatus` / `CourseStudyRecord` **只有类型没有 Mongoose 模型**。
- `generateUUID` 在 `packages/live-service/src/services/consumer-id.ts`，**不在 barrel**，属于深路径事实。
- `console` 的类型是本地手写副本，不来自 `@mooc/db-shared` → 别写成「共享类型消费方」。
- `@mooc/ai-ui` 当前**只有 `ChatBox`**，没有 `Button`。
- `web` 的 6 个业务 BFF 路由用深路径直连 Mongoose，绕过 `server` → 契约里是两条独立通路。
