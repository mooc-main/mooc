# 文档索引（唯一入口）

> 类型：**索引**。最后核对：2026-12-02。
> 这是 Agent 的**唯一定位入口**：先在这里找到命中的文件，**只读命中的那一个**，不要通读 `docs/`。
> 新增/删除/改名 `docs/**` 必须同批更新本文件（`docs:check` 双向校验，不一致 = error）。

## 四类文档的权威边界

| 类型 | 目录 | 回答 | 谁能直接改 |
|---|---|---|---|
| **规则** | `AGENTS.md`（根 + 8 个子级） | Agent 必须怎么做 | Agent 可提，改现有红线需用户确认 |
| **知识 / 现状** | `docs/architecture/`、`docs/contracts/` | 系统**现在是**什么样 | Agent 自主（事实性） |
| **决策 / 原因** | `docs/notes/` | **为什么**这么选、否决了什么、何时失效 | `proposed` 自由；转 `implemented` 需确认 |
| **计划 / 临时** | `.scratch/`（**gitignored**） | 这次任务怎么做 | 随手写，**不入库、不索引** |

## 架构（现状）

| 文件 | 覆盖 | 什么时候读 |
|---|---|---|
| [`architecture/monorepo.md`](./architecture/monorepo.md) | workspace 声明、包清单与依赖图（生成区）、职责边界、新增包清单 | 新增/删除包、改 `pnpm-workspace.yaml`、不清楚某段代码该放哪 |
| [`architecture/runtime.md`](./architecture/runtime.md) | 进程/端口/请求通路/中间件顺序/环境变量清单 | 起服务、改端口、加环境变量、跨进程联调 |
| [`architecture/auth.md`](./architecture/auth.md) | JWT RS256、cookie、白名单、硬编码权限清单、agents 内部密钥 | 动任何接口鉴权、加路由、碰 cookie |
| [`architecture/live.md`](./architecture/live.md) | 直播（WebRTC + HLS 旁路）分层、房间、事件、参数、红线 | 动 `server/src/servers/**`、`packages/live-service/**` |
| [`architecture/ai-learn.md`](./architecture/ai-learn.md) | `web ⇄ agents` 全链路、LangGraph 状态图、checkpoint、数据层、启动顺序 | 动 `agents/**`、`web/src/**/ai-learn/**`、`web/src/app/api/ai-learn/**` |

## 契约（接口形状）

| 文件 | 覆盖 |
|---|---|
| [`contracts/http-api.md`](./contracts/http-api.md) | Express `/api/*` 全量、Next API 路由全量、FastAPI 端点、每条的来源与鉴权级 |
| [`contracts/events.md`](./contracts/events.md) | Socket.IO `/ws/live` + `/ws/chat` 事件名与载荷、ack 信封、SSE 事件、HLS HTTP 约定 |
| [`contracts/shared-types.md`](./contracts/shared-types.md) | 三个 `@mooc/*` 包的真实导出面、消费矩阵、幽灵类型与重复定义 |

## 决策记录（Agent Notes）

规则与生命周期见 [`notes/README.md`](./notes/README.md)。索引由脚本校验，权威清单也在那个字里行间：

| id | status | area | 主题 |
|---|---|---|---|
| [0001](./notes/0001-source-first-package-consumption.md) | implemented | packages/consumption | 共享包源码优先，不指向 dist |
| [0002](./notes/0002-live-media-port-and-readiness.md) | implemented | server/live-media | UDP 端口分段 + HLS 真就绪判据 |
| [0003](./notes/0003-agent-context-layering.md) | implemented | agents/context | 上下文四层结构、摘要、7 条内嵌 ADR |
| [0004](./notes/0004-context-optimization-rollout-plan.md) | archived | agents/context | 0003 的实施计划（**禁止据此改代码**） |
| [0005](./notes/0005-live-ingest-resident-push.md) | proposed | server/live-ingest | 常驻自动推流的选型（**未确认，勿据此改架构**） |
| [0006](./notes/0006-doc-gate-ratchet-and-budgets.md) | implemented | repo/docs-governance | 文档门禁：基线棘轮 + 上下文预算 |

## 指南（怎么做）

| 文件 | 覆盖 |
|---|---|
| [`guides/commands.md`](./guides/commands.md) | 全部可用命令、按包 filter、agents 运行方式、**不存在的东西** |
| [`guides/coding.md`](./guides/coding.md) | ESM/别名/TS strict 差异/命名/既有拼写错误/测试现状/文档写作规范 |
| [`guides/git.md`](./guides/git.md) | husky + lint-staged 真实映射与其三个性质、被跟踪的密钥、gitignore 对 Agent 的影响 |

## AGENTS.md 层级（8 份）

| 文件 | 管辖 |
|---|---|
| [`../AGENTS.md`](../AGENTS.md) | 仓库级规则 + 路由表 + 任务分级 + 变更矩阵 + 硬红线 |
| `../agents/AGENTS.md` | Python AI 后端 |
| `../server/AGENTS.md` | Express/Socket.IO/mediasoup |
| `../web/AGENTS.md` | Next.js 学员端 + BFF |
| `../console/AGENTS.md` | Vite 管理端 |
| `../packages/ai-ui/AGENTS.md` | 组件库 |
| `../packages/db-shared/AGENTS.md` | 共享数据层 |
| `../packages/live-service/AGENTS.md` | 浏览器直播 SDK |

> Codex 实测：只有「仓库根 → 当前 cwd」链路上的 AGENTS.md 会自动注入。从仓库根开会话时
> **子目录 AGENTS.md 不会加载**，所以上表与根文件的「路由表」是人工/AI 都要遵守的硬动作。

## Skills（按需加载，不自动读正文）

| Skill | 触发条件 |
|---|---|
| `mooc-docs-sync` | 任务命中 T2/T3，或用户提到「文档 / spec / 决策 / doc-sync」 |
| `mooc-contract-audit` | 改 `server/src/routers/**`、`web/src/app/api/**`、`agents/router/**`、任一 `packages/*/src/index.ts` 之后 |
| `mooc-decision-note` | 需要新建/流转 `docs/notes/` 记录，或用户问「当时为什么这么定」 |
| `mooc-architecture-map` | 需要跨包影响面分析、依赖方向判断、「改这里还会坏哪里」 |

## 本套文档**不覆盖**的路径

- `be-agents/`、`openspec/`（未跟踪、内容缺失，用途未确认）
- `.agent/`（本次已清空并删除）
- `node_modules/`、`dist/`、`server/tmp/hls/`、`*/logs/`、`.pnpm-store/`

## 已知「未确认」清单（需用户拍板，Agent 不得猜测）

1. Node 运行时基线：`README.md` 写 v20.18.3，本机 v24.x，**所有 package.json 无 `engines`**。
2. `agents/prompts/` 不存在且被 gitignore → 提示词内容完全不可核实，`agents/` 无法从本检出启动。
3. `be-agents/` 与 `openspec/` 的用途与去留。
4. `(mobile-page)` 下没有 ai-learn 路由：移动端无 AI 学习入口，是产品决策还是遗漏。
5. JWT 12h 过期 vs cookie 24h 存活：既有不一致，是否要统一。
6. note 0005（常驻自动推流）仍是 `proposed`：转 `implemented` 需用户确认。
