---
id: "0001"
title: 共享包一律源码优先消费，不指向 dist
status: implemented
area: packages/consumption
date: 2026-08-20
deciders: [chaiyi]
supersedes: []
superseded_by: null
links:
  code:
    - packages/db-shared/package.json
    - packages/live-service/package.json
    - packages/ai-ui/package.json
    - web/next.config.ts
  docs:
    - docs/architecture/monorepo.md
    - packages/ai-ui/AGENTS.md
---

## 决策

`packages/*` 三个共享包对内的**唯一消费入口是 TS 源码**：

| 包 | 入口字段指向 | 出处 |
|---|---|---|
| `@mooc/db-shared` | `main: ./src/index.ts` | `packages/db-shared/package.json` |
| `@mooc/live-service` | `main: src/index.ts` | `packages/live-service/package.json` |
| `@mooc/ai-ui` | `main`/`module`/`types`/`exports["."]` 全为 `packages/ai-ui/src/index.ts`，另有 `exports["./styles/*"]` | `packages/ai-ui/package.json` |

消费方直接编译源码：`web` 侧靠 `transpilePackages: ['@mooc/ai-ui']`（`web/next.config.ts`），
`console`/`server` 侧靠 Vite 与 `tsx` 原生处理 `.ts`。改共享包**无需先构建**，HMR 直通。
`pnpm ai-ui:build` 产出的 `dist/` **仅为将来独立发布预留**，日常不参与链路。

## 为什么

- 全项目 ESM + TypeScript 源码，构建产物会立刻过时，导致「改了源码但运行时用旧 dist」这类难查问题。
- monorepo 内不存在跨仓库版本兼容需求，构建带来的收益（产物缓存、类型隔离）在此为负。
- 三个包保持同一种消费方式，新增第 4 个包时无需再决策。

## 备选方案（已否决）

1. **`exports` 分 `development`/`import` 指向 dist** — 否决：需要为每个包补 watch 构建，且 `pnpm dev` 要并行起多个编译器，成本高于收益。
2. **只用 `console` 端构建、其余走源码** — 否决：产生两种消费心智，容易误改。

## 失效条件（何时推翻本决策）

- 共享包需要**发布到 npm 供仓库外使用** → 届时补 `files`/`publishConfig`/预构建，但内部仍保留源码入口。
- 出现**跨包循环依赖**或**类型检查必须依赖 d.ts** 的实际故障 → 重新评估。

## 红线（给 Agent）

新增 `packages/*` 时，`main`/`types`/`exports` **必须指向 `src/`**，不要让消费方引用 `dist/`；
`web` 侧新增包要同步加进 `next.config.ts` 的 `transpilePackages`（删它会直接白屏，见 `web/AGENTS.md`）。
