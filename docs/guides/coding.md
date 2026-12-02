# 指南：编码规范与工程约束

> 类型：**guides / 规则类**。最后核对：2026-12-02。
> 只收录**有出处**或**已达成共识**的约定；带 ⚠️ 的是当前不一致点，改动前需用户确认。

## 模块系统

全项目 ESM：根与所有包 `"type": "module"`。唯一例外是 `agents/`（Python）。
`server`/`db-shared` 的 `tsconfig` 用 `module: NodeNext` → **import 必须带扩展名**（`import x from './a.ts'`）。
这种 `.ts` 后缀导入在本仓库是**正确写法**，不要"修成"无后缀。

## 路径别名

- 各包 `@/*` → `src/*`
- `server` 额外有 `@mooc/db-shared/*`、`@mooc/live-service/*` 别名（`server/tsconfig.json`）

## TypeScript

| 包 | `strict` | `target` | 说明 |
|---|---|---|---|
| `console` | true | es2024 | |
| `server` | true | ES2020 | `module: NodeNext` |
| `web` | **false** | ES2017 | 唯一非 strict；新代码建议自带显式类型 |
| `packages/db-shared` | true | ES2020 | `module: NodeNext` |
| `packages/live-service` | true | **es2016** | 最老的 target；别在这里用 ES2020+ 语法糖 |
| `packages/ai-ui` | true | ES2022 | |

⚠️ `target` 从 es2016 到 es2024 六个包五种值，**属既有不一致**。新建包用 `ES2022`；不要为统一 target 而批量改老包（T3）。

## 命名与文件组织

- 组件目录 **kebab-case**，入口 `index.tsx`（如 `web/src/components/ai-learn/chat-panel/index.tsx`）。
- 例外：`packages/ai-ui/src/components/<Name>/` 用 **PascalCase**（组件库对外语义）。
- 注释与文档一律**中文**。
- 已知拼写（**不要顺手改**，改名波及面远大于收益）：
  `checkPromssion`、`noPromissionAuth`、`needPromissionUrls`（`server/src/middleware/permissionAuth.ts`）、
  `QINNIU_ASSESSKEY`（七牛，`server/.env`）、`interrup_node`（旧文档写法，代码里实际是 `interrupt_node`）、
  `agents/services/schemas/`（缺 h）。

## ESLint

| 包 | 配置文件 | 状态 |
|---|---|---|
| `console` | `console/eslint.config.js` | flat |
| `server` | `server/eslint.config.mjs` | flat |
| `web` | `web/.eslintrc.json` **和** `web/eslint.config.mjs` | ⚠️ 两套并存 |
| `packages/*` | `eslint.config.js` / `eslint.config.mjs` | flat |

⚠️ 仓库**根没有 eslint 配置**，所以只有 `pnpm lint`（分包）是有效入口，根级 `eslint .` 会失败。

## 测试

现状（**"零测试"的说法是错的**）：

| 位置 | 内容 | 怎么跑 |
|---|---|---|
| `packages/ai-ui/src/components/ChatBox/__tests__/ChatMessageShow.test.tsx` | 1 个 vitest 用例 | `pnpm ai-ui:test` |
| `agents/tests/test_context_manager.py` | 上下文管理 | `cd agents && uv run pytest tests` |
| `agents/tests/test_graph_context.py` | 图上下文 | 同上 |
| `agents/tests/test_learning_context.py` | 学习上下文 | 同上 |

约定：**新代码有可测的纯逻辑就补测试**；`packages/ai-ui` 的组件**必须**有测试（`packages/ai-ui/AGENTS.md` 红线）。
不要求为改样式/改文案补测试。

## React

- `web/next.config.ts` 里 `reactStrictMode: false` —— 不要"顺手开回来"，
  现有直播/媒体代码的初始化依赖单次 effect；开启属 T3。
- 共享包**零运行时依赖**原则（`@mooc/ai-ui` 强制；`react`/`react-dom` 只能是 peerDependencies）。

## Git 与提交

见 `docs/guides/git.md`（唯一权威，含 lint-staged 真实配置）。

## 文档写作规范（本仓库特有）

1. 每篇文档**第一行是 H1，紧随其后是 `> 类型：` 声明**（`architecture / 现状`、`contracts / 现状快照`、
   `notes / 决策`、`guides / 规则类`）—— 这四类的权威边界不可混。
2. `docs/architecture/**` 与 `docs/contracts/**` 的每条断言必须能指向具体文件/符号；写不出出处就删掉或标 `⚠️ 未确认`。
3. 禁止把「打算做」写进 architecture/contracts。
4. 文档内引用文件路径统一用反引号包裹（`` `server/src/app.ts` ``）——这是 `docs-check` 的主要校验面。
   约定：**`docs/**` 里一律写仓库根相对路径**；只有子目录 `AGENTS.md` 允许相对本目录（如 `src/index.ts`）<!-- docs-check:ignore -->。
   带通配符、`<占位>`、`[动态段]`、空格、以 `/` 开头的 token **不校验**（`/api/x` 是路由不是文件）。
   故意写不存在的路径（历史/已删/幽灵依赖）时，该行必须含「不存在 / 已删 / 迁移自 / 幽灵」等声明词，
   或加行内标记 `<!-- docs-check:ignore -->`，否则 error。
5. `docs-check` 的扫描面 = 所有 `AGENTS.md` + `docs/**` + 根 `CLAUDE.md`；**不含** `.agents/skills/**` 与业务代码注释。
6. 更新文档**先读后写、最小差异**，禁止整篇重写。
