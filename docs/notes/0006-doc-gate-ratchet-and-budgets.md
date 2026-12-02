---
id: "0006"
title: 文档门禁走基线棘轮 + CJK 上下文预算，挂在 pre-commit
status: implemented
area: repo/docs-governance
date: 2026-12-02
deciders: [chaiyi]
supersedes: []
superseded_by: null
links:
  code:
    - scripts/docs-gate.mjs
    - scripts/verify-doc-budgets.mjs
    - scripts/doc-budgets.json
    - scripts/docs-check.baseline.json
    - scripts/docs-check.mjs
    - .husky/pre-commit
    - package.json
  docs:
    - AGENTS.md
    - docs/guides/commands.md
---

## 背景

`AGENTS.md` §5 一直写着「改动了 docs/**、AGENTS.md 或包结构时必跑 `pnpm docs:check`」，
但该命令**长期是红的**（49 条 error），且没有任何东西强制它：`.husky/pre-commit` 原本只跑 `lint-staged`，
仓库没有 CI。结果是规则与现实脱节，每次任务都要 Agent 重新人肉判断「这 49 条是不是我引入的」。

要把它变成可执行的门禁，有两个必须回答的问题：**判定口径**（红着怎么算过）和**预算单位**（拿什么量文档的体积）。

## 方案对比

| 决策点 | 选定 | 否决项与原因 |
|---|---|---|
| 判定口径 | **基线棘轮**：存量 error 冻结进 `scripts/docs-check.baseline.json`，只拦新增 | 「必须全绿」——49 条存量一条清不掉，门禁第一天就是红的，只会训练所有人用 `--no-verify` 绕过；「只报不拦」——等于现状，没有变化 |
| 存量处置 | **先冻结，另案清理** | 「顺手清零」——存量根因是 `agents/` 目录不在 git 里（`git ls-files agents/` = 0），49 条全是同一个事实的 49 次投影，删引用会连带删掉真实存在过的系统描述，属独立决策不能夹在门禁里做 |
| 收紧方向 | **只准减不准增**：当前值 < 基线时提示跑 `pnpm docs:baseline` | 「允许上下浮动」——释放的额度会被后来者复用，债务永远不减，棘轮失去意义 |
| 预算单位 | **CJK 字符数 + 拉丁词数** | `wc -w`（`deepseek-harness` 的做法）——英文文档适用，中文整句无空格只算 1 词：`AGENTS.md` 实测 726 词 / 1942 单位 / 9730 字节，用它做预算等于没有预算。纯字节 / 纯字符数则对中英混排不稳定 |
| 预算对象 | **只预算常驻文档**（`AGENTS.md`、`docs/INDEX.md`、`docs/architecture/*`、`docs/contracts/*`、`docs/guides/*`、`docs/notes/README.md`） | 也给 `docs/notes/*.md` 定上限——note 是追加式历史，卡字数会直接抑制「为什么不选另一个」的记载，与 `docs/notes/README.md` 的立意冲突 |
| 上限调整 | **`--tighten` 只降不升**；升必须手改 manifest | `--set` 自动抬上限——门禁自己给自己放行，等于没有约束 |
| 拦截位置 | **`scripts/doc-budgets.json` 手工维护 + git hook** | 只写进 `AGENTS.md` 靠 Agent 自觉——正是现状失败的原因。（CI 门禁是本机制的第二层，仓库当前无 CI，属后续项） |
| 错误身份 | **`(file, msg)` 计数**折叠 | 用 `file:line` 做身份——在文件上方加一行就让全部存量「看起来是新增」，门禁会误报 |

## 结论

`scripts/docs-gate.mjs` 以 `--json` 模式调用 `scripts/docs-check.mjs` 取得结构化 issue，
与基线比对后只拦新增；`scripts/verify-doc-budgets.mjs` 按 `scripts/doc-budgets.json` 校验常驻文档的上下文单位上限。
两者一起挂在 `.husky/pre-commit`，且只在暂存区命中文档 / 规则 / 门禁脚本 / 包清单时运行。
`docs-check.mjs` 本身只增加 `--json` 输出分支，判定语义不变，`pnpm docs:check` 行为与退出码保持原样。

## 后果与红线

1. **`--update` 不是逃生口。** 只有「确实删掉了一条存量债务」之后才允许跑；用它把新增写进基线，等于伪造进度。
2. **基线只准向下。** 提交里 `scripts/docs-check.baseline.json` 的 `total` 增大 = 有人在放宽门禁，必须在提交信息里给理由。
3. **预算上限只准向下。** 抬上限要手改 `scripts/doc-budgets.json` 并写明为什么这些字非留不可；先尝试搬迁与压缩。
4. **门禁是本地约束，可被 `--no-verify` 绕过。** 真正的收敛保证需要 CI；接 CI 时直接把 `pnpm docs:gate && pnpm docs:budgets` 作为一步，不需要新工具。
5. **预算逼出的正确动作是搬迁，不是删信息。** 规则超限时把它下沉到子级 `AGENTS.md` 或 `docs/`；理由下沉到 note；细节下沉到生成区。
6. **`docs:check` 与 `docs:gate` 不是一回事。** 前者是只读全量明细（含 `--fix` 写文件能力），后者只做新增判定；不要拿 gate 的 PASS 当作「文档全对」。
7. **pre-commit 跑全量 docs-check**，不是只跑改动文件。文档校验依赖全仓视图（INDEX 收录、area 唯一性、包清单一致性），按文件裁剪会漏判。

## 失效条件

- `agents/` 进入版本控制（或明确判定为外部仓库）后，49 条存量应一次性清零，基线文件随之删除或归零——届时判定口径可退回「必须全绿」。
- 仓库接入 CI 后，hook 层降级为「本地早失败」的便利，权威门禁转移到 CI；此时 hook 内容可精简为 `pnpm docs:gate`。
- 文档若转为英文为主，预算单位可换回 `wc -w`；转换前 CJK 单位必须保留，否则预算静默失效。
- 常驻文档数量或形态大改（如 `docs/contracts/` 改为从源码生成）时，`scripts/doc-budgets.json` 的覆盖面需同步重划。
