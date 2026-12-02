# AGENTS.md — `agents/`（AI 学习后端）

覆盖范围：`agents/**`。**本目录是独立 uv/Python 项目，不在 pnpm workspace 内。**
全局规则见仓库根 `AGENTS.md`；本节仅补充局部约定，并**覆盖**根文件关于「包结构」的部分（本目录不是 pnpm 包）。

## 定位与边界

- 职责：多轮对话诊断学习目标与掌握程度，产出可运行的交互式微学习 HTML 页面；对话状态与消息持久化到 PostgreSQL。
- **不是**：不做课程/用户/直播业务（那些在 `server/`），不直接对浏览器暴露（经 `web/` 的 Next.js 代理，见 `docs/architecture/ai-learn.md`）。
- 技术栈：FastAPI（SSE 流式）、LangGraph + LangChain、psycopg 连接池 + SQLAlchemy + langgraph-checkpoint-postgres、Python 3.14（`.python-version`）。

## 必须遵守（局部红线）

1. **必须在本目录下运行**：整个项目**没有任何 `__init__.py`**，依赖 Python 隐式命名空间包，import 均从本目录根部出发（如 `from database.postgres.orm import orm`）。不要改成常规包结构。
2. `services/schemas/` **是既有 typo（缺 h）**，import 写作 `from services.schemas.public import`。**不要修正**——改名波及面远大于收益。
3. 新增配置**只加到 `config/settings.py`**（pydantic-settings `BaseSettings`，进程环境变量优先于 `.env`）。**不要再直接用 `os.getenv()` / `load_dotenv()`**。
4. `targets` ↔ `target_nodes` 存在**循环外键**，用 `use_alter=True` 延迟建 FK；破坏它会让建表拓扑排序卡死。
5. `MasteryState` 枚举**取值是中文**（未接触/已接触/理解程度未知/初步掌握/稳定掌握/迁移掌握），且被 `values()` 复用于建表 CHECK 约束。**不要英文化取值**。
6. 建表靠 `orm.create_tables()` 幂等自动建表，**没有迁移框架**（`database/migrations/` 下是手工 SQL 补丁）；改 schema 必须自行处理存量表。
7. 业务学习状态的**唯一事实源是 `targets` / `target_nodes` 表**；对话摘要只是背景，**不得当作进度来源**。依据 `docs/notes/0003-agent-context-layering.md`。

## 常用命令

| 命令 | 说明 |
|---|---|
| `uv sync` | 安装依赖（**在本目录执行**） |
| `uv run uvicorn main:app --reload` | 开发服务，默认 `http://localhost:8000`，文档在 `/docs` |
| `uv run pytest tests` | 运行 `tests/` 下 3 个上下文相关测试（无 pytest 配置/脚本声明，需直接调用） |

环境变量（`.env`）：`LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL_NAME`（默认走本地代理）、`POSTGRES_URL`。
`.env` 含 LLM API key 且**被 git 跟踪**（已知安全问题，未处理，见根文件红线 8）。

## 本目录文档指针

- 请求链路、LangGraph 状态图、checkpoint 与 thread_id、数据层分层 → `docs/architecture/ai-learn.md`
- 对外 HTTP/SSE 接口清单 → `docs/contracts/http-api.md`、`docs/contracts/events.md`
- 上下文分层决策 → `docs/notes/0003-agent-context-layering.md`
- 提示词：代码 `from prompts.loader import load_prompt` 引用 `prompts/chat/*.md`，但该目录**被根 `.gitignore` 的 `**/prompts/**` 排除，仓库内不可见**。
  > ⚠️ 未确认：提示词正文内容无法从本仓库核实。涉及提示词的改动需用户在本地环境确认。

## 局部事实修正

- 本目录**有测试**（`tests/test_context_manager.py`、`tests/test_graph_context.py`、`tests/test_learning_context.py`）。旧文档中"零测试"的说法不成立。
- `README.md` 原为 0 字节占位，已删除；本文件是其替代。
