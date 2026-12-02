# 判级细则（AGENTS.md §4/§5 的展开版）

> 权威简表在根 `AGENTS.md`。本文件只补边界案例与「拿不准时怎么判」，不要把本文件当规则来源反向引用。

## T0–T3 边界案例

| 情形 | 级别 | 说明 |
|---|---|---|
| 改一个组件的 className / 间距 / 文案 | T0 | 不碰文档 |
| 修 bug，行为回到文档已描述的样子 | T1 | 文档无需动 |
| 修 bug，但顺带改了对外行为（返回形状、事件名、状态码） | T2 | 必须查 `docs/contracts/` |
| 新增一个内部 hook，不出包 | T1 | 包内私有、不进 barrel → 不改 `shared-types.md` |
| 新增导出（进了 `packages/*/src/index.ts`） | T2 | `docs/contracts/shared-types.md` 同批改 |
| 加一个环境变量 | T2 | `docs/architecture/runtime.md` 清单 + 所在域文档 |
| 换端口 / 改 UDP 段 | T3 | 触碰红线，且需 note（历史出过事故） |
| 新增 workspace 包 | T3 | 走 `docs/architecture/monorepo.md` §新增包清单 全 7 步 |
| 删除一个包 / 目录 | T3 | 同批：`monorepo.md`（--fix）、`INDEX.md`、该目录 `AGENTS.md`、消费方 imports |
| 改 `pnpm-workspace.yaml` | T3 | 生成区会立刻 error |
| 重构但行为完全不变 | T1–T2 | 模块职责边界表述变了才改 architecture |
| 引入新依赖 / 升级运行时 | T3 | 必须建 note |

## 变更 → 文档动作全表

| 变更 | architecture | contracts | notes | INDEX | AGENTS |
|---|---|---|---|---|---|
| UI 样式 / 文案 | — | — | — | — | — |
| 组件内部逻辑 | 视情况 | — | — | — | — |
| 新增公共组件 | `ai-learn.md`（若接入） | `shared-types.md` | — | — | `packages/ai-ui/AGENTS.md` |
| 修改包导出面 | 视情况 | `shared-types.md` | 换消费方式才建 | — | 消费方 |
| 新增 HTTP 接口 | 视情况 | `http-api.md` | — | — | — |
| 改接口鉴权 | `auth.md` | `http-api.md` | 换鉴权方式才建 | — | 红线可能变 |
| 新增 WS 事件 | 视情况 | `events.md` | 换信令语义才建 | — | — |
| 改 SSE 事件/载荷 | `ai-learn.md` | `events.md` | 增删枚举值才建 | — | — |
| 改数据模型 | `ai-learn.md`(PG) / `live.md`(Mongo) | `shared-types.md` | 语义变更要建 | — | — |
| 改端口 / 进程拓扑 | `runtime.md` | — | 要建 | — | 根红线 |
| 新增环境变量 | `runtime.md` | — | — | — | 视情况 |
| 新增 / 删除包 | `monorepo.md`（--fix） | `shared-types.md` | 要建 | 要改 | 子级 AGENTS.md |
| 改模块职责边界 | 对应架构文档 | — | 要建 | — | 子级 AGENTS.md |

## 什么时候**必须**建 note

只有这 6 类（详见 `docs/notes/README.md`）：依赖或运行时变化、跨包接口形态变化、数据模型或存储选型变化、
存在 ≥2 可行方案且将来会被问「为什么不选另一个」、推翻既有决策、新增长期红线。

**口诀**：删掉这段文字，未来的人会失去一个「为什么不那样做」的答案吗？否 → 不建 note。

## 脚本查不出、必须靠对照代码的 5 件事

`pnpm docs:check` 只验链接、路径 token、包清单、note 元数据。以下要人工/Agent 语义核对：

1. 文档写的接口**行为**是否与代码一致（返回什么、何时抛错、谁回调 ack）。
2. 文档里的**顺序与时序**（中间件顺序、信令时序）是否仍成立。
3. barrel 的**导出符号集合**是否与 `shared-types.md` 表格一致（脚本只校验包目录）。
4. 「未确认」条目是否被用户某次改动顺带回答了。
5. 是否把 `proposed` 的设想写成了现状。
