# 架构：AI 学习模块（`web` ⇄ `agents`）

> 类型：**architecture / 现状**。最后核对：2026-12-02。
> 依据：`agents/main.py`、`agents/router/*.py`、`agents/services/mastery_chat.py`、`agents/agents_services/agents/chat.py`、
> `web/src/app/api/ai-learn/[...path]/route.ts`、`web/src/services/ai-learn/`、`web/src/components/ai-learn/`。
> 上下文分层**为什么**这样做 → `docs/notes/0003-agent-context-layering.md`。接口逐条清单 → `docs/contracts/`。

## 全链路

```
浏览器 (web 桌面端 /ai-learn/*)
   │  只有同源请求，不带 AGENTS_API_URL
   v
Next.js middleware  ── matcher 含 /api/ai-learn/:path* ──> 解析 JWT，注入 userId 请求头
   v
Next 通配代理  web/src/app/api/ai-learn/[...path]/route.ts   (runtime=nodejs, dynamic=force-dynamic)
   │  注入 x-request-id / x-user-id / x-internal-secret；无 userId -> 401 {message:'暂无权限'}
   │  上游 = `${AGENTS_API_URL}/api/${path}`，透传 query 与 body
   v
FastAPI  agents/main.py  (uvicorn :8000)
   │  router/common/auth.py 校验 X-Internal-Secret + X-User-Id（两个路由都挂 CurrentUserId）
   ├─ POST /api/mastery_chat   -> SSE 流
   └─ GET  /api/targets*       -> JSON
   v
LangGraph  agents/agents_services/agents/chat.py（compiled graph，checkpointer=PostgresSaver）
   v
PostgreSQL  业务表 targets / target_nodes / messages / target_generated_displays + LangGraph checkpoint 表
```

- 浏览器**拿不到也看不到** `AGENTS_API_URL` 与 `INTERNAL_API_SECRET`（只在 Next 服务端读取）。
- 代理会剔除 hop-by-hop 响应头，并强制 `x-accel-buffering: no`（否则 nginx 会缓冲掉 SSE）。
- 上游异常统一返回 **502** `{message:'AI 学习服务暂时不可用'}`。

## 页面与前端结构（`web`）

| 路径 | 作用 |
|---|---|
| `web/src/app/(content-page)/ai-learn/page.tsx` | AI 学习入口页 |
| `web/src/app/(content-page)/ai-learn/chat/{page,client}.tsx` | 对话页 |
| `web/src/components/ai-learn/{chat-panel,welcome-chat,target-tree,content-viewer}/` | UI 组件 |
| `web/src/components/ai-learn/types.ts` | 本地类型；`import type { ChatMessage as AiUiChatMessage } from '@mooc/ai-ui'` |
| `web/src/services/ai-learn/{api,use-target-chat,types,index}.ts` | 数据层与 SSE 消费 |
| `web/src/app/global.scss` | `@import '@mooc/ai-ui/styles/theme.css'`（ai-ui 令牌入口） |

> ⚠️ 现状：ai-learn **只在 `(content-page)`（桌面端）下有路由**，`(mobile-page)` 里只有 `m-live`。移动端没有 AI 学习入口。
> 这属既有产品决策还是遗漏，**未确认**。

## LangGraph 状态图（实测 `agents/agents_services/agents/chat.py` 的 `build_graph()`）

> 本图与仓库历史文档「四节点」描述**不一致**：实际是 6 节点 + 3 个条件路由。以代码为准。

```
                     ┌──────────────────────────────┐
      START ────────>│ start_router_node            │  input_type=='learning_action' 且带 learning_action?
                     └───────┬──────────────┬───────┘
                     是      │              │ 否
                            v              v
          estimate_learning_state_node   chat_node  ──chat_router_node──┐
                            │            (conditions_satisfied          │
                 estimate_router_node     && content_info?)              │
                    │                ├─ 是 ──> generate_node ──> END     │
              其他  │  =='next_node' └─ 否 ──> interrupt_node ──> END <──┘
                    v
             continue_node ──> chat_node        next_node ──> interrupt_node
```

| 节点 | 职责 | 备注 |
|---|---|---|
| `chat_node` | 结构化输出 `ChatResponse`，产出 conditions_satisfied / question / options / learning_node / mastery_state / content_info | 带 `RetryPolicy` + `TimeoutPolicy` + `error_handler` |
| `generate_node` | 生成完整可运行的交互式 HTML 微学习页 | 独立超时配置 |
| `estimate_learning_state_node` | 依据学习操作评估掌握状态 | 带 RetryPolicy |
| `interrupt_node` | 返回追问与选项 | **名字易误导：没有用 LangGraph `interrupt()`**，靠发 `question` SSE 并结束本轮实现「打断」 |
| `continue_node` | 写回评估摘要 + `chat_directive='regenerate_current'`，回到 `chat_node` | — |
| `next_node` | 推进到下一节点，流向 `interrupt_node` | — |

`interrupt_node` / `generate_node` 都是普通节点，END 由图结构决定；下一轮以**同 `thread_id`** 再次请求延续。

## Checkpoint 与 thread_id

- `thread_id = target_id`：一个学习目标 = 一条对话线程（`agents/services/mastery_chat.py` 的 `config`）。
- checkpointer 由 `langgraph-checkpoint-postgres` 提供，单例见 `agents/database/postgres/checkpoint.py` 的 `async_chat_checkpoint`。
- `build_graph()` 会先断言 `chat_checkpoint.saver is not None` —— **初始化顺序是硬约束**。

## 启动顺序（`agents/main.py` 的 lifespan，不可重排）

1. `postgres_db.get_pool()`（psycopg `ConnectionPool` 单例）
2. `await chat_checkpoint.initialize()`（建 checkpoint 表）
3. `chat_agent.get_agent()`（编译图，内部缓存；**必须在 checkpointer 就绪后**）
4. `orm.create_tables()`（幂等建业务表）
关闭：`chat_checkpoint.close()` → `orm.close()` → `postgres_db.close()`

## 数据层（三层）

| 层 | 位置 | 说明 |
|---|---|---|
| 连接 | `agents/database/postgres/{postgres_pool,orm,checkpoint}.py` | SQLAlchemy engine 用 `creator=pool.getconn` **复用 psycopg 池** |
| 模型 | `agents/database/schemas/{targets,target_nodes,messages,target_generated_displays,base}.py` | 表名 `targets` / `target_nodes` / `messages` / `target_generated_displays`；`targets ↔ target_nodes` **循环外键**，靠 `use_alter=True` |
| 访问 | `agents/database/repository/*_repository.py` | 每表一个类，统一 `orm.session()` 管事务 |

**迁移**：无 Alembic。`agents/database/migrations/` 下是 3 个手工 SQL 补丁
（`20260929_fix_target_generated_displays_fk.sql`、`20261005_targets_user_id_text.sql`、`20261007_targets_target_state.sql`），
改 schema 必须自行处理存量表 —— 属 T3。

## 状态归属（红线）

- **学习进度唯一事实源 = `targets` / `target_nodes` 表**；对话摘要只是上下文压缩的产物，**不得当进度读**。
- `MasteryState` 枚举**取值是中文**（未接触/已接触/理解程度未知/初步掌握/稳定掌握/迁移掌握），
  且 `values()` 被复用来生成建表 CHECK 约束 → 改取值 = 改数据库约束，属 T3。
- `agents/services/schemas/` 是既有 typo（缺 h），import 写作 `from services.schemas.public import`，**不要修正**。

## 错误载荷（所有 `agents` JSON 接口统一）

`{"success": false, "code": "<CODE>", "message": "<中文>", "details": null}`
出处：`agents/router/common/exception_handler.py` 的 `build_error_payload`。
异常类见 `agents/router/common/exception.py`：`NotFoundError`→404/`NOT_FOUND_ERROR`、`LLMRequestError`→503/`LLM_REQUEST_ERROR`、
校验失败→422/`VALIDATION_ERROR`。SSE 内部错误码如 `AGENT_NODE_TIMEOUT`。

## 提示词（不可核实区）

`chat_node` / `generate_node` / 摘要 3 处 `from prompts.loader import load_prompt`，引用
`prompts/chat/{content_info,content_show_v3,estimate_learning_state,context_summary,summary_target_title}.md`。
> 🔴 **`agents/prompts/` 在当前工作区不存在**，且被根 `.gitignore` 的 `**/prompts/**` 排除 → 仓库内**完全无法核实提示词内容**。
> 结论：`agents/` 目前**不能独立启动**（`load_prompt` 会抛 `FileNotFoundError("prompt获取失败失败")`）。
> 涉及提示词的任何文档都必须写「未确认」，禁止凭模型名/文件名编造提示词行为。
