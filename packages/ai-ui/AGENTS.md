# AGENTS.md — `@mooc/ai-ui`（共享组件库）

覆盖范围：`packages/ai-ui/**`。全局规则见仓库根 `AGENTS.md`；两者冲突时**本文件优先**（更近的约定优先，见根 §2）。

## 定位

MOOC 平台的共享 React 组件库。**源码优先**：`package.json` 的 `main`/`module`/`types`/`exports` 全部指向 `./src/index.ts`，消费方直接编译 TS 源码——改组件**无需构建**，HMR 直通。
`pnpm build` 产出 ESM + `.d.ts` 到 `dist/`，**仅为将来独立发布预留，日常不要让消费方指向 dist**。依据 `docs/notes/0001-source-first-package-consumption.md`。

技术栈：React 19（peer `>=18`）、TypeScript strict、Vite 7、Tailwind CSS 4、Vitest 4。
当前消费方：`web/`（已接入）。`console/` 未接入。

## 目录现状（实测）

```
packages/ai-ui/
  src/index.ts                        # 公共 barrel，唯一对外出口
  src/components/ChatBox/             # 目前唯一组件（复杂组件，非三件套）
    ChatBox.tsx / ChatInput.tsx / ChatMessages.tsx
    sections/ChatMessageShow.tsx
    index.ts
    __tests__/ChatMessageShow.test.tsx
  src/styles/theme.css                # Tailwind v4 @theme 设计令牌
  src/styles/index.css                # playground 专用入口（消费方勿引）
  src/utils/cx.ts                     # 零依赖 class 合并
  src/utils/json.ts
  playground/src/App.tsx              # 预览应用（pnpm ai-ui:dev）
  vite.config.ts                      # 双用途：dev 以 playground 为 root；build 走 lib 模式
```

设计令牌（`src/styles/theme.css` 的 `@theme`）：`--color-primary-{50,100,500,600,700}`、`--radius-ui`、`--shadow-ui`
→ 对应可用类：`bg-primary-600`、`rounded-ui`、`shadow-ui` 等。

## 新增组件标准步骤

1. 建 `src/components/<Name>/`：`<Name>.tsx`（typed props 函数组件）+ `index.ts`（re-export 组件与类型）+ `__tests__/<Name>.test.tsx`。
   **参照物用 `ChatBox`**（仓库内**不存在** `Button`，旧文档中的"参照 Button"是错的）。简单组件可只建三件套；`ChatBox` 因内部拆分才多了 `sections/` 与子文件——按需选择，不要为凑模板拆文件。
2. 在 `src/index.ts` 导出组件**与其类型**。
3. 样式只用 Tailwind 工具类 + `theme.css` 令牌类；**不硬编码色值、不新增 CSS 文件**。
4. 补测试（至少覆盖渲染与交互）。
5. 在 `playground/src/App.tsx` 加用法示例，确保预览可见。

## 红线

- 不改 `exports` 指向（源码优先是团队惯例，与 `@mooc/db-shared`、`@mooc/live-service` 一致）。
- 组件**零运行时依赖**：不引 classnames/clsx/lodash 等 runtime deps；class 合并只用 `src/utils/cx.ts`。
- `react` / `react-dom` 保持 peerDependencies，不得移入 dependencies。
- 公共导出只经 `src/index.ts`；消费方**禁止深路径导入** `@mooc/ai-ui/src/...`。
- 每个组件必须有测试；每个公共组件必须出现在 playground。
- 新增导出后 `docs/contracts/shared-types.md` 必须同批更新（T2）。

## 常用命令

| 命令 | 说明 |
|---|---|
| `pnpm ai-ui:dev` | playground 开发服务器（HMR 直通 src） |
| `pnpm ai-ui:test` | Vitest（watch：`pnpm --filter @mooc/ai-ui test:watch`） |
| `pnpm ai-ui:build` | 构建 ESM + d.ts 到 `dist/` |
| `pnpm ai-ui:lint` | ESLint（flat config） |

等价于 `pnpm --filter @mooc/ai-ui <script>`。

## 文档指针

- 对外导出面清单 → `docs/contracts/shared-types.md`
- 消费方接入约束 → `web/AGENTS.md`（已接入）、`console/AGENTS.md`（待接入）
