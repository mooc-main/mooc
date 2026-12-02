---
name: mooc-decision-note
description: 新建或流转 docs/notes 技术决策记录。当引入/移除/升级依赖或运行时、改变跨包接口形态、改变数据模型或存储选型、存在两个以上可行方案且将来会被问「为什么不选另一个」、推翻既有决策、新增长期红线，或用户问「当时为什么这么定 / 这条决策还有效吗」时使用。不触发：改样式、修 bug、重命名、补测试、按既有 note 落地的小步实现、单纯补写现状文档。
metadata:
  short-description: Agent Notes 生命周期管理
---

# 决策记录（Agent Notes）

`docs/notes/` 只回答**为什么**。现状写 `docs/architecture/`，接口写 `docs/contracts/`，规则写 `AGENTS.md`，
本次任务的步骤写 `.scratch/`（不入库）。同一个决策的文字只允许出现在一个 note 里。

## 先过门槛（多数任务不该建 note）

命中下面任意一条才建，否则**直接改对应文档**：

1. 引入 / 移除 / 升级依赖或运行时。
2. 改变跨包、跨服务的接口形态（换协议、换调用方向、换鉴权方式，不只是加字段）。
3. 改变数据模型或存储选型。
4. ≥2 个可行方案，且将来有人会问「为什么不选另一个」。
5. 推翻既有决策。
6. 新增长期红线（不看历史就无法理解代码为什么这么写）。

**口诀**：删掉这段文字，未来的人会失去一个「为什么不那样做」的答案吗？

## 建 note

```bash
ls docs/notes/            # 取最大编号 +1，编号永不复用
```

frontmatter 模板与必填字段见 `docs/notes/README.md`（缺字段 = docs-check error）。新建一律 `status: proposed`。

正文四段足够：**背景 / 方案对比（含被否决的及原因）/ 结论 / 后果与红线**。
每条 `links.code`、`links.docs` 必须是仓库根相对且真实存在的路径。

## 状态流转

```
proposed ──(用户确认)──> implemented ──(被取代/场景消失)──> archived
```

- Agent 可自主：建 `proposed`、更新 `implemented` 的 `links`、把明显失效的标 `archived`（要在汇报里点明）。
- **必须用户确认**：`proposed → implemented`、任何改变现有行为的选型、删除 note。
  未确认前，禁止把 proposed 的内容搬进 `docs/architecture/`。

## 转 implemented 的连锁动作（同一次任务内完成）

1. `status: implemented` + 填 `deciders`。
2. 同步受影响的 `docs/architecture/**` 与 `docs/contracts/**`（写现状，不写理由，理由留在 note）。
3. 新增长期红线 → 同步根 `AGENTS.md` §6 或子级 `AGENTS.md`。
4. 同步 `docs/notes/README.md` 索引行（`--fix` 会按 id 保留备注列）与 `docs/INDEX.md` 的 note 表。
5. `pnpm docs:check`。

## 归档 / 防矛盾

- 取代旧 note：新 note 填 `supersedes: ["旧id"]`，旧 note 改 `status: archived` + `superseded_by: "新id"`，**双向都要填**。
- 同一 `area` 出现两条 `implemented` 是 error。解法不是改 status，而是写新 note 取代旧的。
- `implemented` note 与 architecture 冲突：先信代码，再判谁过时，当次任务内修正。

## 汇报

说明：新建/改动了哪条 note、状态从什么变成什么、**哪些需要用户拍板**（未确认前保持 proposed）。
