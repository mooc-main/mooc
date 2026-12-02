# 指南：Git 工作流与提交检查

> 类型：**guides / 规则类**。最后核对：2026-12-02。
> 本文件取代并修正了原根目录 `LINT_STAGED_CONFIG.md`（已删除；其中内嵌的 lint-staged 配置**缺 `packages/ai-ui` 一条**，与 `package.json` 不一致）。
> 唯一权威配置以根 `package.json` 的 `lint-staged` 字段为准，本文件是它的说明。

## 提交钩子

```
.husky/pre-commit  ->  pnpm lint-staged
```

- `husky` 由根 `package.json` 的 `"prepare": "husky"` 在安装时装配。
- `lint-staged` **只 lint 变更文件所属的子项目**，不是全量。这是刻意的性能取舍。
- 安装钩子失败（如 `pnpm install` 时 husky 不可用）不会报错阻断——`prepare` 是 best-effort。

## lint-staged 实际映射（与 `package.json` 逐条对齐）

| 变更路径 glob | 执行 |
|---|---|
| `console/**/*.{ts,tsx,js,jsx}` | `pnpm --filter console lint` |
| `server/**/*.{ts,tsx,js,jsx}` | `pnpm --filter server lint` |
| `web/**/*.{ts,tsx,js,jsx}` | `pnpm --filter web lint` |
| `packages/db-shared/**/*.{ts,tsx,js,jsx}` | `pnpm --filter @mooc/db-shared lint` |
| `packages/live-service/**/*.{ts,tsx,js,jsx}` | `pnpm --filter @mooc/live-service lint` |
| `packages/ai-ui/**/*.{ts,tsx,js,jsx}` | `pnpm --filter @mooc/ai-ui lint` |
| `*.{json,js,ts,md}` | `echo 'Root configuration files changed - consider running full lint check'` |

### 三个必须知道的性质

1. **`docs/**` 与 `AGENTS.md` 只命中最后一条 `echo`** —— 即 **lint-staged 不会拦下任何文档问题**。
   文档一致性只能靠 `pnpm docs:check`（见下）。
2. **`.md` 命中 `*.{json,js,ts,md}` 的 glob 只匹配仓库根目录**（前导无 `**/`），子目录 md 不会触发任何检查。
3. **没有 typecheck、没有测试、没有 docs:check 在钩子里** —— 需要时手动跑，或在评审阶段要求。

## 分支与提交信息

- 约定式前缀 `feat:` / `fix:` / `refactor:` / `docs:` / `chore:`，**未强制**（无 commitlint）。
- 文档与代码改动**必须在同一次提交**（根 `AGENTS.md` §5 护栏 7）：`docs:` 前缀只用于纯文档提交。
- 当前工作分支：`feat/ai-docs`（本次文档体系建分支）。

## 被跟踪但本该忽略的文件（现状，别惊动）

```
server/src/middleware/jwt/pem/private_key.pem
server/src/middleware/jwt/pem/public_key.pem
web/src/middlewares/jwt/pem/private_key.pem
web/src/middlewares/jwt/pem/public_key.pem
web/tsconfig.tsbuildinfo
```

根 `.gitignore` 里已有 `pem` 规则，但**对已跟踪文件无效**，所以密钥仍在库里（安全问题，见 `docs/architecture/auth.md`）。
清理需 `git rm --cached` + 轮换密钥 = **T3，必须用户确认**，不要自发执行。

## `.gitignore` 中与 Agent 相关的条目

| 规则 | 影响 |
|---|---|
| `.env**` | 所有 `.env*` 都不入库 → Agent **看不到**运行时配置值，只能从代码里 `process.env.X` 反推需要哪些变量 |
| `**/prompts/**` | `agents/prompts/` 不入库 → 提示词对 Agent 不可见（`docs/architecture/ai-learn.md` 已标注） |
| `logs` / `tmp` | `server/tmp/hls/` 的分片、`agents/logs/*.log` 不可作为事实来源 |
| `dist` | 共享包产物不入库，与源码优先策略一致（`docs/notes/0001-…`） |
| `.scratch/` | **Agent 的临时计划区**，本次新增；实施计划写这里，不入库 |

## 文档一致性检查（本仓库新增的唯一自动化）

```bash
pnpm docs:check                  # 只读
pnpm docs:fix                       # 重算 monorepo.md 生成区 + 同步 notes 索引
```

建议：改动 `docs/**`、`AGENTS.md`、`pnpm-workspace.yaml`、任一 `package.json` 时**手动跑**。
不加入 `pre-commit`（会把纯代码提交也拖慢，且 `docs-check` 需要全仓库文件遍历）——
如果日后想加，属 T3，需先测出耗时。

## 无 CI

`.github/`、`.gitlab-ci.yml`、`Jenkinsfile` 均不存在。**仓库内唯一的自动化就是上面这个 pre-commit。**
所以「跑过 `pnpm lint` / `pnpm docs:check`」这类断言只能由 Agent 在汇报里自称，无人工流水线兜底。
