---
name: mooc-docs-sync
description: 判断一次代码改动影响哪些文档并同步更新，然后跑 docs-check。当任务命中 T2/T3、改动了 packages/*/src/index.ts 或 server/src/routers/** 或 web/src/app/api/** 或 agents/router/**、新增/删除/改名包或目录、改了端口/环境变量/依赖，或用户提到「文档 / spec / 决策 / doc-sync / 更新架构」时使用。不触发：改样式、文案、修 bug、补测试、格式化、纯重命名等 T0/T1 任务。
metadata:
  short-description: 代码改动后判定并同步文档
---

# MOOC 文档同步

目标：**文档跟着代码走，但不为文档编内容**。一份信息只有一个权威来源。

## 前置

先读仓库根 `AGENTS.md` 的 §3 文档路由表 与 §5 变更矩阵。本 Skill 只补充判定细节，不复述它们。

## 流程

1. **确定变更面**。别猜，用命令：
   ```bash
   git diff --name-only HEAD          # 已跟踪改动
   git status --short                 # 含新增/删除
   ```
   把路径映射到「域」：`server/` `web/` `console/` `agents/` `packages/*`，再细化到模块。
2. **只读命中的文档**。入口是 `docs/INDEX.md`——它每行都写了「什么时候读」。
   不要通读 `docs/`，也不要一次性把 `docs/architecture/*` 全读进来。
3. **判级**。见 `references/grading.md`（T0–T3 边界、Note 门槛、变更→文档动作全表）。
4. **动手改文档，与代码同批完成**。规则：
   - 现状变了 → 改 `docs/architecture/**` 或 `docs/contracts/**`（事实性，Agent 自主）。
   - 选型变了 → 走 `mooc-decision-note`（需用户确认才能 implemented）。
   - 只有局部约定变了 → 改对应子目录 `AGENTS.md`；跨包红线变了才改根 `AGENTS.md`。
   - 新增/删除/改名 `docs/**` → 同批改 `docs/INDEX.md`（漏了是 error）。
   - 包结构变了 → `pnpm docs:fix` 重算 `docs/architecture/monorepo.md` 生成区，**别手改**。
5. **反查是否写多了**：同一条信息如果出现在两处，删掉非权威那份，改成链接。
6. **校验**：
   ```bash
   pnpm docs:check      # error 必须为 0
   ```
   报错时先判断是**文档错了**还是**代码与文档意图不符**。默认文档该向代码认错——除非代码是意外改动。

## 禁止

- 为了满足检查而编造不存在的文件、导出、接口、组件（例：仓库里没有 `Button`，就别写）。
- 把 `.scratch/` 里的临时计划、或 `status: proposed` 的 note 内容写进 architecture。
- 用「通常 / 一般 / 应该」掩盖没核实——写不出来源路径就标 `> ⚠️ 未确认：…`。
- 给普通改动新建 `docs/notes/` 记录。

## 汇报格式

```
文档：改动 N 个文件（列出路径 + 一句话原因）；未改动：<命中的文档> 因为 <原因>
检查：pnpm docs:check → error=0 warn=<n>
待确认：<需要用户拍板的点，没有就写「无」>
```
