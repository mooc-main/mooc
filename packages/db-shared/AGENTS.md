# AGENTS.md — `@mooc/db-shared`（共享数据层）

覆盖范围：`packages/db-shared/**`。全局规则见仓库根 `AGENTS.md`。

## 定位与边界

- 职责：MongoDB 连接与模型、Redis 客户端、日志器、数据库操作辅助——被 `server/` 与 `web/` 共用。
- 源码优先消费（`main` 指向 `./src/index.ts`），无构建步骤。
- 依赖：mongoose 8、redis 5、winston 3。**只放数据层依赖**，不要掺入 UI/业务逻辑。

## 必须遵守（局部红线）

1. **本包的模型被两条通道同时使用**：`server/` 的 Express 路由 **和** `web/src/app/api/**` 的 Next 路由（后者直连 Mongoose）。
   改模型字段前必须 grep 两侧调用点——这是最容易漏的连带影响面。
2. **模型改动属 T3**：本仓库**无 Mongoose 迁移机制**，改 schema 不会自动落到已有集合。需先出 note 说明存量数据如何处理。
3. `connectDB` 读取 `MONGO_URI` 或 `NEXT_PUBLIC_MONGO_URI`（**服务端变量名出现在共享包里**，改动会同时影响两端）。
4. `redisRequest` 是**单例**，基于 hash 的操作；不要在本包外再建第二个 Redis 客户端。
5. 新增导出必须同步 `docs/contracts/shared-types.md`（T2，Agent 自主）。

## 常用命令

| 命令 | 说明 |
|---|---|
| `pnpm --filter @mooc/db-shared lint` | ESLint（`--ext .ts,.tsx`） |

无 build / test 脚本（源码优先，测试目前只在 `packages/ai-ui`）。

## 文档指针

- 模型清单与导出面 → `docs/contracts/shared-types.md`
- 认证/权限如何用这些数据 → `docs/architecture/auth.md`
