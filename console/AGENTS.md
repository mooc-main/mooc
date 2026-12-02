# AGENTS.md — `console/`（管理端 SPA）

覆盖范围：`console/**`。全局规则见仓库根 `AGENTS.md`。

## 定位与边界

- 职责：运营/管理员后台——课程、人员（用户/角色/权限）、直播管理、系统设置。
- 框架：Vite 7 + React 19 + antd 5 + Tailwind 4；路由 react-router v7；状态 Redux Toolkit。
- 入口 `console/src/main.jsx`（**注意：入口是 JSX，本包 TS/JS 混用**）。
- 依赖 `@mooc/live-service`。**`@mooc/ai-ui` 尚未接入本包**（无依赖声明、无 import）。

## 必须遵守（局部红线）

1. **dev 代理**：`/api` → `http://localhost:3004`（见 `console/vite.config.ts`）。改后端端口要同步这里。
2. **`SOCKETIO_HOST` 经 `define` 注入**（不是 `import.meta.env` 直接读），并依赖 `.env.development` / `.env.production`。新增同类常量需同时改 `define` 与 env 文件。
3. **`build.minify: false`**（当前配置）——产物未压缩，是既有选择，不要顺手打开后当成性能修复提交。
4. **antd 5 + React 19 需 `@ant-design/v5-patch-for-react-19`**，移除会出现渲染异常。
5. 路由结构：`/login`、`/regist` 独立；`/` 为 Layout，子路由 `/course`（list/add/edit/:id/chapters/:id）、`/person`（user/role/permission）、`/live`（list/:id）、`/system`（course-status）。
6. `vite-plugin-eslint` 当前**被注释掉**，lint 走 `pnpm console:lint`。不要以为保存即 lint。

## 常用命令

| 命令 | 说明 |
|---|---|
| `pnpm console:dev` | Vite 开发服务器 |
| `pnpm console:build` / `pnpm console:start` | 构建 / `vite preview` |
| `pnpm console:lint` | ESLint（`--config eslint.config.js`） |

## 接入 `@mooc/ai-ui`（尚未完成）

需三步：`console/package.json` 加 `"@mooc/ai-ui": "workspace:^"`；`console/src/styles/tailwind.css` 追加 `@import '@mooc/ai-ui/styles/theme.css';` 与 `@source`；`pnpm install`。
**这属 T1（单包接入）**，但要改 Tailwind 扫描配置，做完必须实跑 `pnpm console:dev` 验证样式未被 purge。
