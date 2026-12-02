# 契约：`@mooc/*` 包导出面

> 类型：**contracts / 现状快照**。最后核对：2026-12-02。
> 「导出面」= 消费方**实际能 import 的符号全集**，由 `export *` 的 barrel 决定，不是「设计上该暴露什么」。
> 权威 barrel 文件：各包 `packages/*/src/index.ts`。改导出必须同批改本表（**T2**）。
> 三包一律源码优先消费 → `docs/notes/0001-source-first-package-consumption.md`。

## 消费矩阵（谁在用哪个包）

| 包 | `server` | `web` | `console` | 依据 |
|---|---|---|---|---|
| `@mooc/db-shared` | ✅ | ✅ | ❌ | 各 `package.json` 的 `dependencies` |
| `@mooc/live-service` | ❌ | ✅ | ✅ | 同上 |
| `@mooc/ai-ui` | ❌ | ✅ | ❌ | 同上 + `web/next.config.ts` 的 `transpilePackages` |

> ⚠️ 现状：`console` **尚未接入** `@mooc/ai-ui`（无依赖、无 `@source`、无 `@import theme.css`）。
> 旧文档写「console / web 尚未接入」——**只有 console 成立**。接入步骤见 `packages/ai-ui/README.md`。

## 1. `@mooc/db-shared` — barrel `packages/db-shared/src/index.ts`

barrel 实际内容：`export * from './mongo/models/index.ts'`、`export * as mdaction from './utils/database/actions.ts'`、
`export * from './utils/index.ts'`、`export { connectDB, redisRequest }`。

### 运行时导出（7 个符号 + 1 个命名空间）
| 符号 | 种类 | 来源 |
|---|---|---|
| `connectDB` | default 转 named 的函数；URI 取 `MONGO_URI` 或 `NEXT_PUBLIC_MONGO_URI` | `packages/db-shared/src/mongo/index.ts` |
| `redisRequest` | **`RedisRequest` 类的单例实例**（`redisClient` 可能为 `null`，用前判空） | `packages/db-shared/src/redis/index.ts` |
| `mdaction` | 命名空间，含 `createDoc` `findOneDoc` `findDocs` `findAll` `updateDoc` `deleteDoc` `countDocs` | `packages/db-shared/src/utils/database/actions.ts` |
| `logger` | winston 实例 | `packages/db-shared/src/utils/index.ts` → `packages/db-shared/src/utils/logger/index.ts` |

### 模型导出（9 个 Mongoose model）
`Course` · `CourseChapter` · `CourseStatus` · `Information` · `InformationTypeModel` · `Live` · `Permission` · `Role` · `User`
来源：`packages/db-shared/src/mongo/models/index.ts`

> 🔴 **模型名 ≠ 导出名**：`InformationTypeModel` 导出名带 `Model` 后缀，而同目录的 type 叫 `InformationType`
> （`InformationType` 是**类型**，`InformationTypeModel` 才是**模型**）—— 极易写错，改名属 T3（会同时破坏 server 与 web）。

### 类型导出（12 个）
`CourseChapterType` · `CourseEnrollmentStatusType` · `CourseEnrollmentType` · `CourseStatusType` · `CourseStudyRecordType` ·
`CourseType` · `InformationType` · `InformationTypeType` · `LiveType` · `PermissionType` · `RoleType` · `UserType`

> ⚠️ **幽灵类型警告**：`CourseEnrollmentType` / `CourseEnrollmentStatusType` / `CourseStudyRecordType`
> 是从 `course.ts` re-export 的**类型**，但 models 索引里**没有** `CourseEnrollment` / `CourseEnrollmentStatus` / `CourseStudyRecord` **模型导出**。
> 旧 `CLAUDE.md` 把这些当成可 import 的运行时模型列出，是**错的**——`import { CourseEnrollment } from '@mooc/db-shared'` 会得到 `undefined`。
> 需要报名/学习记录能力时属 T3（要新建模型 + note）。

### 深路径导入（现状，不推荐但已存在）
`server` 与 `web` 都有 `from '@mooc/db-shared/index.ts'` 与 `from "@mooc/db-shared/src/utils/database/actions"`
（见 `server/src/server.ts`、`web/src/app/api/course/home/route.ts`）。
db-shared 的 `package.json` **没有 `exports` 字段**，所以深路径 import 合法（只有 `@mooc/ai-ui` 声明了 `exports` 白名单）。

## 2. `@mooc/live-service` — barrel `packages/live-service/src/index.ts`

barrel：`export * from './services/live-hook'` + `export * from './services/socketio'`

| 符号 | 种类 | 来源 |
|---|---|---|
| `useMediaStream` | Hook：管理 remote / mic / camera 三路 MediaStream | `packages/live-service/src/services/live-hook.ts` |
| `useMediasoup` | Hook：transports / producers / consumers | 同上 |
| `useSocketIo` | Hook：连 `/ws/live` + 事件绑定 | `packages/live-service/src/services/socketio.ts` |
| `getRouterRtpCapabilities` | 泛型函数 | 同上 |
| `getReport` | 函数，`direction: 'send'\|'recv'` | 同上 |
| `getProduces` | 函数 | 同上 |
| `getConsumer` | 函数 | 同上 |
| `requestWs` | **所有 ack 事件的唯一入口**（信封解包 + 10s 超时） | 同上 |
| `WsRequestError` | class extends Error，带 `code` | 同上 |
| `ProducerTypes` | type `'microphone'\|'camera'\|'screen-video'\|'screen-audio'` | `live-hook.ts` |
| `ControlStateNamesType` | type `'microphoneState'\|'screenState'\|'cameraState'` | `live-hook.ts` |
| `UseMediaStreamType` | interface | `live-hook.ts` |
| `UserType` · `RoleType` · `LiveType` | type（**与 db-shared 同名但独立定义**） | `socketio.ts` |
| `WsAck` | type | `socketio.ts` |

> 🔴 **不在导出面内**：`packages/live-service/src/services/consumer-id.ts` 的 `generateUUID`——
> 该文件**没有**被 barrel re-export，属包内私有。别在文档或消费方里把它当公共 API。
> ⚠️ **重复定义**：`UserType` / `RoleType` / `LiveType` 在 `@mooc/db-shared` 与 `@mooc/live-service` 各有一份。
> 两者字段形状相近但**不是同一类型**，混用会出隐蔽错误。收敛为单一来源属 T3。
> 🔴 事件名与载荷形状在 `docs/contracts/events.md`，本表只管符号。

## 3. `@mooc/ai-ui` — barrel `packages/ai-ui/src/index.ts`

**值导出（1 个）**：`ChatBox`
**类型导出（7 个）**：`ChatBoxProps` · `ChatMessage` · `MessageContent` · `MessageQuestionContent` · `MessageRole` · `MessageStatus` · `MessageThinkingContent`

**子路径导出**（`packages/ai-ui/package.json` 的 `exports`）：
| 子路径 | 指向 | 用途 |
|---|---|---|
| `"."` | `packages/ai-ui/src/index.ts` | 组件与类型 |
| `"./styles/*"` | `./src/styles/*` | 唯一合法用法：`@mooc/ai-ui/styles/theme.css` |
| `"./package.json"` | `./package.json` | 工具链需要 |

实际消费点（`web`）：
- `web/src/app/global.scss` → `@import '@mooc/ai-ui/styles/theme.css'`
- `web/src/components/ai-learn/chat-panel/index.tsx`、`web/src/components/ai-learn/welcome-chat/index.tsx` → `import { ChatBox }`
- `web/src/components/ai-learn/types.ts` → `import type { ChatMessage as AiUiChatMessage }`

> 🔴 **只有一个组件**：当前**不存在** `Button` 或任何其它组件（旧文档「参照 Button 复制三件套」是错的）。
> `src/styles/index.css` 是 **playground 专用**入口，消费方**勿引**（会带进 playground 的 Tailwind 装配）。
> `sideEffects: ["**/*.css"]` 已声明——新增 CSS 导出前先确认 tree-shaking 不会吃掉它。

## 4. 维护规则

1. 改任一 `packages/*/src/index.ts` 的导出项 → 同批更新本表（T2）。
2. 新增导出**必须**同时出现在 `docs/contracts/` 与消费方；只加 barrel 不改本表 = `docs:check` 通过但契约过时，
   因此**评审时人工对照**，`docs-check` 目前只能校验路径与包清单，无法校验导出符号集合（见 `docs/INDEX.md` 的「可自动 vs 只能语义」）。
3. 删除/重命名公共导出 = **破坏性变更**，属 T3，需 note（谁会受影响）。
4. 禁止「为了文档好看」写代码里不存在的符号。
