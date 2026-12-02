# 指南：命令速查

> 类型：**guides / 规则类**（Agent 可直接复制执行）。最后核对：2026-12-02。
> 依据：根 `package.json` 的 `scripts` 与各包 `package.json`。端口/进程含义见 `docs/architecture/runtime.md`。

## 根目录（`pnpm <script>`）

| 命令 | 实际执行 | 备注 |
|---|---|---|
| `pnpm server:dev` | `pnpm --filter server dev` → `tsx watch --include './src/*' ./src/server.ts` | 改 `server/**` 会重启并**清空直播房间态** |
| `pnpm web:dev` | `pnpm --filter web dev:web` → `NODE_OPTIONS='--inspect' PORT=3001 next dev` | 带 inspector |
| `pnpm console:dev` | `pnpm --filter console dev` → `vite` | `/api` 代理到 `localhost:3004` |
| `pnpm ai-ui:dev` | `pnpm --filter @mooc/ai-ui dev` → `vite`（root=playground） | 组件预览 |
| `pnpm ai-ui:test` | `vitest run` | 仓库内**唯一**可跑的 JS 测试 |
| `pnpm ai-ui:lint` | `eslint .` | |
| `pnpm server:build` / `console:build` / `web:build` | 各自 build | server 走 `NODE_ENV=production vite build` |
| `pnpm build` | `server:build & console:build & web:build` | **`&` 并行，非 `&&`**：任一失败不会让退出码变红 |
| `pnpm lint` | 顺序 lint 6 个包（`&&`） | 全量 lint 的唯一入口 |
| `pnpm server:start` / `console:start` / `web:start` | 生产/预览启动 | web 固定 3008 |
| **`pnpm docs:check`** | `node scripts/docs-check.mjs` | 改 `docs/**`、`AGENTS.md`、包结构后必跑 |

## 按包

```bash
pnpm --filter <pkg> <script>
```

包名（`package.json` 的 `name`）：`console` · `server` · `web` · `@mooc/db-shared` · `@mooc/live-service` · `@mooc/ai-ui`。

> ℹ️ **实测**：`pnpm --filter db-shared` 与 `pnpm --filter @mooc/db-shared` **都能解析**（pnpm 允许省 scope 匹配）。
> 根 `lint` 脚本里两种写法混用（`--filter db-shared` 与 `--filter @mooc/ai-ui`），**不是 bug**，
> 别把它当错误去「统一」——统一成带 scope 的写法可以，但属纯格式化（T0），不要顺带改别的。

## web 的第二个进程

```bash
pnpm --filter web dev:server      # nodemon -> node ./server.mjs，Express 包 Next，端口 PROXY_PORT(默认 3002)
```

日常只跑 `pnpm web:dev` 就够了；`dev:server` 只在验证生产 Express 外壳（CORS 头）时才需要。

## agents（Python）— **必须先进目录**

```bash
cd agents
uv sync                                     # 装依赖
uv run uvicorn main:app --reload            # :8000，文档 /docs
uv run pytest tests                         # 3 个上下文相关测试
```

> 为什么不能从仓库根跑：`agents/` 没有任何 `__init__.py`，import 从该目录根部出发（根 `AGENTS.md` 红线 4）。
> `pyproject.toml` 里**没有** `[project.scripts]`，也**没有** test/lint 脚本声明 → 只能直接 `uv run pytest`。
> 🔴 当前从本检出去跑会失败：`agents/prompts/` 不存在（见 `docs/architecture/ai-learn.md` 提示词一节）。

## 文档工具

```bash
pnpm docs:check                 # 只读校验，不改文件（error>0 时退出码 1）
pnpm docs:fix                   # 重算 monorepo.md 的 GENERATED 区 + 同步 notes/README.md 索引（保留人工备注列）
```

## 提交

```bash
git add -A && git commit -m "feat: …"    # .husky/pre-commit 自动跑 pnpm lint-staged
```

详见 `docs/guides/git.md`。

## 没有的东西（别白找）

- ❌ 无 CI（`.github/` 不存在）
- ❌ 无根级 `typecheck` / `format` / `test` 脚本
- ❌ 无 API 文档生成器（无 Swagger/OpenAPI）
- ❌ 无数据库迁移工具（Mongoose 直接建集合；PG 侧只有 `agents/database/migrations/` 里 3 个手工 SQL）
