# AGENTS.md — MOOC 仓库级 Agent 规则

本文件是本仓库对 AI Agent 的**唯一规则入口**（Codex 自动注入）。
这里只写「规则 + 导航」：系统现状在 `docs/architecture/`，接口契约在 `docs/contracts/`，
决策原因在 `docs/notes/`。**不要在本文件里复述这些内容**，只写指针。

> `CLAUDE.md` 已退化为本文件的垫片，不再维护正文。新内容一律进本文件或 `docs/`。

---

## 1. 运行时与包结构（事实）

pnpm workspace 6 包 + 1 个独立 Python 服务（不在 workspace 内）：

| 目录 | 名称 | 角色 | 技术 |
|---|---|---|---|
| `console/` | console | 管理端 SPA | Vite 7 + React 19 + antd 5 |
| `web/` | web | 学员端（桌面 + 移动） | Next.js 15 App Router |
| `server/` | server | 主后端 | Express 5 + Socket.IO + mediasoup |
| `packages/db-shared/` | `@mooc/db-shared` | 共享数据层 | mongoose 8 + redis 5 + winston |
| `packages/live-service/` | `@mooc/live-service` | 浏览器直播 SDK | mediasoup-client + socket.io-client |
| `packages/ai-ui/` | `@mooc/ai-ui` | 共享 React 组件库 | Vite 7 + Tailwind 4 + Vitest |
| `agents/` | — | AI 学习后端 | FastAPI + LangGraph + PostgreSQL（**uv 项目**） |

运行时：Node v24.x（本机实测）/ pnpm@10.7.1 / 全项目 ESM（`"type": "module"`）。
> ⚠️ 未确认：`README.md` 声明 v20.18.3，但所有 package.json **均无 `engines` 字段**，两处不一致。以 `README.md` 为准还是本机版本为准，待用户确认。

命令见 `docs/guides/commands.md`。

---

## 2. 权威源与优先级

**一份信息只有一个权威位置。** 写之前先确认它属于哪一类：

| 类别 | 唯一位置 | 回答的问题 |
|---|---|---|
| 规则 | `AGENTS.md`（根 + 各级） | Agent 必须怎么做 |
| 知识（现状） | `docs/architecture/`、`docs/contracts/` | 系统**现在是**什么样 |
| 决策（原因） | `docs/notes/` | **为什么**这么选、否决了什么、何时失效 |
| 计划（临时） | `.scratch/`（**不入库**） | 这次任务怎么做 |

冲突解决优先级（高→低）：

```
用户当前明确指令
  > 离被改文件最近的 AGENTS.md
  > 根 AGENTS.md
  > docs/**（知识与决策）
  > Skills（建议性，不授予任何权限）
  > Agent 默认习惯
```

补充规则：
- 局部 `AGENTS.md` 覆盖根规则时，**必须在该文件内注明覆盖了哪一条**。
- `docs/**` 与代码冲突时：**以代码为准，并在本次任务内修正文档**，不要沿用过时描述。
- `docs/notes/` 中 `status: implemented` 的记录优先于 `docs/architecture/` 的描述；发现不一致当次修正 architecture。

### 反重复硬规则

1. `docs/architecture/*.md` **只写「是什么」，禁止写「为什么」**。需要理由时只允许链接到 note，不得复述。
2. `docs/notes/*.md` **只写「为什么 / 备选方案 / 失效条件」**，不复述架构细节，链接到 architecture。
3. `AGENTS.md` **不复述 docs 正文**，只写规则与「什么任务读什么文档」。
4. 同一决策不得同时以文字出现在两处。

---

## 3. 文档路由表

> **关键机制（实测）**：会话从仓库根启动时，Codex **只注入根到 cwd 链路上的 AGENTS.md**；
> 子目录 `AGENTS.md` 不会自动加载。因此**下表是强制的**：动某个路径前先读对应文件，不要凭印象改。

| 将要修改的路径 | 先读 |
|---|---|
| 任意路径（每次任务开始） | `docs/INDEX.md` |
| `console/**` | `console/AGENTS.md` |
| `server/**` | `server/AGENTS.md`、`docs/architecture/live.md`（动直播/媒体时）、`docs/architecture/auth.md`（动鉴权时） |
| `web/**` | `web/AGENTS.md`、`docs/architecture/ai-learn.md`（动 AI 学习时） |
| `packages/ai-ui/**` | `packages/ai-ui/AGENTS.md` |
| `packages/db-shared/**` | `packages/db-shared/AGENTS.md`、`docs/contracts/shared-types.md` |
| `packages/live-service/**` | `packages/live-service/AGENTS.md`、`docs/contracts/events.md` |
| `agents/**` | `agents/AGENTS.md`（**该目录必须单独进入，无法从仓库根运行**）、`docs/architecture/ai-learn.md` |
| 任何对外接口/事件/导出面 | `docs/contracts/` 对应文件 |
| 新增包 / 改 `pnpm-workspace.yaml` | `docs/architecture/monorepo.md` |

`docs/` 不会自动加载——按需读，只读命中的文件，**不要整目录通读**。

---

## 4. 任务分级（决定文档动作量）

先判级，再动手。**T0/T1 通常零文档动作，这是正常结果，不是遗漏。**

| 级别 | 判定 | 开发前 | 开发后文档动作 |
|---|---|---|---|
| **T0** 微改 | 样式/文案/注释/typo，不改行为 | 无 | 无 |
| **T1** 局部 | 单包内部逻辑、bugfix、复用现有契约的新页面/组件 | 该包 `AGENTS.md` | 一般无；职责边界变了才改 |
| **T2** 跨包/契约 | 改 HTTP/SSE/Socket.IO 接口、`@mooc/*` 导出面 | 契约 + 相关包 `AGENTS.md` | **同步 `docs/contracts/`**（Agent 自主） |
| **T3** 架构/选型 | 新增删除包、数据模型、技术选型、模块职责重划、跨服务协议变更 | architecture + notes | 先出 proposed note → **等确认** → 实现 → note 转 implemented → 同步 architecture → 必要时改 `AGENTS.md` |

---

## 5. 变更 → 文档动作矩阵（摘要）

完整判定细则在 `.agents/skills/mooc-docs-sync/SKILL.md`（命中 T2/T3 或用户提及文档时读取）。
配套三个（同在 `.agents/skills/`，按需加载，正文不自动进上下文）：
`mooc-contract-audit` 契约核对 · `mooc-decision-note` 决策记录生命周期 · `mooc-architecture-map` 跨包影响面。

| diff 命中 | 级别 | 动作 | 权限 |
|---|---|---|---|
| 样式 / 文案 / 内部实现 / 格式化 / 补测试 | T0–T1 | 无 | — |
| 新增页面或组件（复用现有接口） | T1 | 无；新模块 → 该包 `AGENTS.md` 模块清单 | Agent |
| `server/src/routers/**`、`web/src/app/api/**` | T2 | `docs/contracts/http-api.md` | Agent 自主 |
| `agents/router/**`、`agents/services/schemas/public.py` | T2 | `docs/contracts/events.md` | Agent 自主 |
| `packages/*/src/index.ts` 导出项 | T2 | `docs/contracts/shared-types.md` | Agent 自主 |
| Socket.IO 事件名（`server/src/servers/**`、`packages/live-service/**`） | T2 | `docs/contracts/events.md` | Agent 自主 |
| `pnpm-workspace.yaml`、新增/删除包 | T3 | `docs/architecture/monorepo.md` + 新包 `AGENTS.md` | Agent 建，人确认 |
| 数据模型 / 存储 / 选型 / 依赖增删 | T3 | note + architecture | **必须确认** |
| 模块职责边界重划 | T3 | 相关 `AGENTS.md` + architecture | **必须确认** |

**Note 创建门槛**（防泛滥）——只在命中以下任一条时建：
引入/移除依赖或运行时 · 改变跨包跨服务接口**形态** · 改变数据模型或存储选型 · 存在 ≥2 可行方案且日后需要解释 · 推翻既有决策 · 新增长期红线。
**明确禁止**为以下建 note：改样式、重命名、修 bug、补测试、格式化、纯性能优化、按既有 note 的小步落地。

### 防臆造护栏（不可违反）

1. **无出处不写**：每条文档断言必须能指向具体文件/符号；契约表格每行含来源路径。
2. **禁止把「打算做/将来会」写进 `docs/architecture/`**，只能写在 `status: proposed` 的 note 里。
3. **先读后写、最小差异**：更新任何文档前必须先读它，只改受影响段落，**禁止整篇重写**（会丢他人内容、引入幻觉）。
4. **写前查重**：grep `docs/INDEX.md` 与 `docs/` 全文，已有同主题文档就更新，不新建。
5. **不确定就标注**：无法从代码证实时写 `> ⚠️ 未确认：<原因>`，**禁止猜测**。
6. **删除需说明**：删掉文档内容要在汇报里写明理由。
7. 文档更新必须与代码改动**在同一次提交**里，不留「回头再补」。

### 提交前自检

```bash
pnpm docs:gate         # 门禁：error 零新增（存量冻结在 scripts/docs-check.baseline.json）+ 常驻文档预算
pnpm docs:check        # 全量明细；改动了 docs/**、AGENTS.md 或包结构时必跑
```
门禁两条红线（理由见 `docs/notes/0006-doc-gate-ratchet-and-budgets.md`）：
存量 error **只准减不准增**——修掉后跑 `pnpm docs:baseline` 收紧，**不得用 `--update` 掩盖新增**；
`scripts/doc-budgets.json` 的上限**只准降不准升**，要升必须手改该文件并写明理由。

### 汇报格式（涉及文档时必须用）

```
代码：<文件 → 一句话>
文档：更新 <路径> / 判定无需更新——理由 <…>
检查：pnpm docs:check = pass | fail | 未涉及文档
待确认：<note 状态 / 标注的未确认项>
```

---

## 6. 硬红线（来自 `docs/notes/`，违反即造成线上事故）

1. **mediasoup worker RTC 端口段（20000–39999）与 ffmpeg 预留段（40000–49000）必须错开**；改动任一侧都要同步防火墙放行段。详见 `docs/notes/0002-live-media-port-and-readiness.md`。
2. **禁止用 bind 方式探测 UDP 端口可用性**（历史上探测 socket 泄漏导致整段端口被占死）。
3. **`/hls` 与 `/ws/*` 当前无鉴权**（已知并接受，非疏漏）；不要顺手"补上"鉴权而不同步 `docs/architecture/live.md`。
4. **`agents/` 没有任何 `__init__.py`**，依赖隐式命名空间包，import 从该目录根部出发——**必须在 `agents/` 下运行**，且不要把目录改成常规包结构。
5. **`packages/*` 一律源码优先消费**（`exports` 指向 `src/`），**不要让消费方指向 `dist/`**。详见 `docs/notes/0001-source-first-package-consumption.md`。
6. **`agents/services/schemas/` 是既有 typo（缺 h）**，import 写作 `from services.schemas.public import`——**不要"顺手修正"**，改动范围不值得。
7. **权限校验用服务端硬编码 URL 列表**（`server/src/middleware/`，非完整 RBAC）——是现状不是 bug，改它属 T3。
8. **JWT 用 RS256 非对称密钥，PEM 文件当前被 git 跟踪**（已知安全问题，未处理）——不要在文档里写成"已修复"。
