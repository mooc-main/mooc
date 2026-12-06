# `docs/notes/` — 技术决策记录（Agent Notes）

**只回答「为什么」。** 这里不放系统现状（在 `docs/architecture/`）、不放接口清单（在 `docs/contracts/`）、
不放规则（在 `AGENTS.md`）、不放本次任务的实施步骤（在 `.scratch/`，不入库）。

同一决策的文字**只允许出现在一个 note 里**；architecture 需要理由时只链接过来，不复述。

---

## 生命周期

```
proposed ──(用户确认)──> implemented ──(被新 note 取代 / 场景消失)──> archived
              │
              └──(被否决)──> 直接以 archived 落库，正文写明否决原因
```

| status | 含义 | 谁能设 | 约束 |
|---|---|---|---|
| `proposed` | 提议中，尚未拍板 | Agent 可建 | 正文可写「打算做什么」；**architecture 里禁止出现其内容** |
| `implemented` | 已生效的现状背后的决策 | **只有用户确认后** Agent 才能从 proposed 改过来 | 同一 `area:` 至多 1 条 `implemented`（`docs-check` 强制） |
| `archived` | 已被取代 / 失效 | Agent 可改，需在汇报中说明 | 必须填 `superseded_by: "<id>"`，指向取代它的 note |

## frontmatter（必填）

```yaml
---
id: "0005"                       # 4 位递增，与文件名前缀一致
title: 一句话结论
status: proposed|implemented|archived
area: server/live-media          # kebab 命名空间；implemented 唯一性的分组键
date: 2026-12-02                 # 决策日期，不是文档修改日期
deciders: [chaiyi]               # 拍板人；proposed 阶段可为空
supersedes: []                   # 本 note 取代了哪些旧 note（id）
superseded_by: null              # 被谁取代（archived 时必填）
links:
  code: []                       # 相关源码路径（仓库根相对路径，docs-check 校验存在性）
  docs: []                       # 相关文档路径（同上）
---
```

## 什么时候**必须**建 note

命中任一条即建（T3）：

1. 引入 / 移除 / 升级**依赖或运行时**（新框架、换存储、换构建工具）。
2. 改变**跨包 / 跨服务的接口形态**（不只是加字段，而是换协议、换调用方向、换鉴权方式）。
3. 改变**数据模型或存储选型**（新表、新集合、字段语义变更、迁移策略）。
4. 存在 **≥2 个可行方案**且将来有人会问「为什么不选另一个」。
5. **推翻既有决策**（新 note + 把旧 note 改 `archived` 并填 `superseded_by`）。
6. 新增**长期红线**（违反即造成事故、且不看历史就无法理解为什么这么写的约束）。

## 什么时候**不许**建 note

改样式 / 文案 / 重命名 / 修 bug / 补测试 / 格式化 / 纯性能优化 / **按既有 note 落地的小步实现** /
单纯补全已有文档没写到的事实 —— 这些**直接改对应文档**，不产生 note。

> 判断口诀：**「删掉这段文字，未来的人会失去一个『为什么不那样做』的答案吗？」**
> 否 → 不建 note。

## 归属与批准

- **Agent 可以**：新建 `proposed`；按事实更新 `implemented` note 的 `links`；把明显失效的 note 标 `archived`（需在汇报中说明）。
- **必须用户确认**：`proposed → implemented`；任何改变**现有行为**的选型；删除 note。
- 用户口头批准后，Agent 在同一次任务内完成：note 转 `implemented` → 同步 `docs/architecture/` → 必要时同步 `AGENTS.md` 红线。

## 防矛盾（同一 area 只有一个真相）

- `docs-check` 规则：**同一 `area` 出现 ≥2 条 `status: implemented` → error**。
  解决办法不是改 status，而是写一条新 note 用 `supersedes: [旧的]` 并把旧的改成 `archived`。
- `implemented` note 与 `docs/architecture/**` 冲突时：先信代码，再判是谁过时，当次任务内修正。
- 文件名 `NNNN-kebab-title.md`，编号**永不复用**，即使该 note 被 archived。

## 索引

<!-- BEGIN CHECKED: notes-index -->
本区由 `scripts/docs-check.mjs` 与 `docs/notes/*.md` 的 frontmatter 比对：`id`/`status`/`area` 不一致或行缺失 = error。
「备注」列是人工写的索引注释，`--fix` 会按 id 保留原文（新行留空）。请勿手工增删行。

| id | 标题 | status | area | 备注 |
|---|---|---|---|---|
| [0001](./0001-source-first-package-consumption.md) | 共享包一律源码优先消费，不指向 dist | implemented | packages/consumption | 新增包的默认约束 |
| [0002](./0002-live-media-port-and-readiness.md) | 直播媒体端口分段与 HLS 真就绪判据 | implemented | server/live-media | 5 条红线均来自线上事故 |
| [0003](./0003-agent-context-layering.md) | Agent 上下文分层与摘要策略 | implemented | agents/context | 迁移自 `agents/docs/`，含 7 条内嵌 ADR |
| [0004](./0004-context-optimization-rollout-plan.md) | Agent 上下文优化实施计划（已落地，转为归档） | archived | agents/context | 实施计划而非决策，被 0003 取代；禁止据其改代码 |
| [0005](./0005-live-ingest-resident-push.md) | 常驻自动推流走 server 进程内 timer + ffmpeg 推 RTP | proposed | server/live-ingest | 选型待用户确认；LIVE_INGEST_* 构建期内联，改 env 需重新 build |
| [0006](./0006-doc-gate-ratchet-and-budgets.md) | 文档门禁走基线棘轮 + CJK 上下文预算，挂在 pre-commit | implemented | repo/docs-governance | 基线只准减；预算只准降；可 --no-verify 绕过 |
<!-- END CHECKED: notes-index -->
