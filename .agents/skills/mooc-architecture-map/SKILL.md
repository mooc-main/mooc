---
name: mooc-architecture-map
description: 跨包影响面分析与依赖方向判断。当需要回答「改这里还会坏哪里」、判断某段代码该放哪个 app/package、评估重构波及面、检查依赖方向是否越界（如 packages 反向依赖 app），或用户问「这几个包什么关系」时使用。不触发：单文件小改动、已明确只涉及一个包且无跨包边界的任务、纯样式问题。
metadata:
  short-description: 跨包依赖与影响面分析
---

# 架构影响面分析

不要凭印象画图。先用命令取事实，再下结论。

## 事实来源（按优先级）

1. `docs/architecture/monorepo.md` 的生成区（包清单 + 依赖图，由 `package.json` 算出，最可信）。
2. `rg` 实际 import（生成区只覆盖 workspace 内部边，跨端调用/深路径导入要 grep）。
3. `docs/architecture/runtime.md`（进程、端口、请求通路）。
4. 各子目录 `AGENTS.md` 的「禁止越界」。

## 依赖方向（现状）

```
console  -> @mooc/live-service
server   -> @mooc/db-shared
web      -> @mooc/db-shared, @mooc/live-service, @mooc/ai-ui
```

`@mooc/*` 三个包**不得反向依赖任何 app**；`packages/db-shared` 不得引 HTTP 框架；
`packages/live-service` 不含 Node 端代码、不硬编码服务地址。发现违背 → 报告，不悄悄修。

## 两条数据通路（最容易踩）

`server`（Express）与 `web`（Next API 路由）**都直连 Mongoose**：`web` 的 6 个业务 BFF 路由
用 `@mooc/db-shared/src/utils/database/actions` 深路径绕过 Express。改数据模型必须同时看两侧，
只改一侧会造成行为分叉。

`agents`（FastAPI + PostgreSQL）**不在 pnpm workspace 内**，独立 uv 项目，与 `server` 是两套存储，
不要假设它们共享 Mongo。

## 命令

```bash
# 谁依赖了这个包/文件
rg -n "from \"@mooc/<pkg>|from '@mooc/<pkg>" web console server -g '*.{ts,tsx}'
rg -n "import .*['\"](\.\./)+|@mooc/[a-z-]+/src/" web console server -g '*.{ts,tsx}'  # 深路径/跨层
# 反向：某模块被谁引用
rg -n "<SymbolOrPathFragment>" --glob '!node_modules' --glob '!dist'
# 端口与进程边界
rg -n "20000|40000|49000|reserveUdpPortBlock" server/src -g '*.ts'
```

## 输出格式

```
变更点：<文件/符号>
直接波及：<包/模块清单，每条附 grep 证据路径>
间接波及：<运行时/端口/环境变量/鉴权链路>
跨边界风险：<是否触发红线、是否需进 docs/notes>
不确定：<标注「未确认」，不猜测>
```

结论若要写进文档，走 `mooc-docs-sync`；本 Skill 只负责把影响面查清。
