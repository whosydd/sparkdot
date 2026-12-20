---
name: prepare-tickets
description: 把想法或原始 issue 准备成 spec/PRD 和可交给 fanout 的 GitHub tickets：先在临时目录草拟 spec 与 ticket 批次，用 Jev Gate A 判断，通过后才发布 issue 并打 ready-for-agent。用于 /skill:prepare-tickets <issue 编号 | 需求描述>。
disable-model-invocation: true
---

# Prepare tickets

把 `to-spec` 和 `to-tickets` 包成一个带 Jev 判断的前置发布流程。**草稿先不发布**：spec 或一批 ticket 先写到临时状态目录，调用 Jev Gate A；只有通过（或用户明确确认）才在 GitHub 创建 issue 并打 `ready-for-agent`。

已安装的 matt skills 只读引用，不修改 `.pi/git` 下任何文件。

## 输入

`/skill:prepare-tickets <issue 编号 | 需求描述>`

支持两种起点：

- GitHub issue 编号（如 `42`）：以该 issue 作为原始意图，最终 spec gate 会通过 `--issue 42` 把 issue 全文和评论交给 Jev；
- 自然语言需求：把用户的原始请求与当前会话里已经确认的约束写入 `origin.md`，作为后续 spec gate 的意图对照。

若输入是尚未整理清楚的原始 issue 或需求，先按项目现有流程问清必要信息（或参考 matt `triage` / `grilling`），再进入下面的草稿流程。

## 只读参考

开始前完整读取以下文件，按其流程与模板执行；本 skill 只覆盖“草稿先于发布 + Jev gate”的差异：

- `.pi/git/github.com/whosydd/pi-mattpocock-skills/skills/engineering/to-spec/SKILL.md`
- `.pi/git/github.com/whosydd/pi-mattpocock-skills/skills/engineering/to-tickets/SKILL.md`

同时阅读仓库文档：`AGENTS.md`、`GLOSSARY.md`、`DESIGN.md`、`docs/agents/*`、`docs/adr/`（如存在），沿用其中的领域词汇与约定。

## 初始化状态目录

在仓库根目录执行并**记下 `state_dir` 的字面路径**，后续每条命令都显式使用它：

```sh
repo_root=$(git rev-parse --show-toplevel)
skill_dir="$repo_root/.pi/skills/prepare-tickets"
state_dir="${TMPDIR:-/tmp}/prepare-tickets-$(basename "$repo_root")-$(date +%s)"
mkdir -p "$state_dir"
```

状态目录里的草稿不是仓库文件，不要提交。若输入是需求描述而不是 issue 编号，把用户原始请求和已确认约束写入 `$state_dir/origin.md`。

## 阶段 1：草拟 spec/PRD 并运行 Jev spec gate

1. 按 `to-spec` 的流程和模板起草完整 spec，写完放到 `$state_dir/spec-draft.md`。
   - 保留 `to-spec` 第 2 步：先和用户确认测试 seam。
   - **小任务拆分**：把方案拆成一组小、独立且可验证的交付单元；每个单元写明清晰的边界（包含什么、明确不包含什么）和可观测的验收目标，不要把多个独立目标混成一个大任务。
   - spec 的 `Out of Scope` 必须写明相邻但不在本次范围的内容，避免后续 ticket 扩大边界。
   - 此时**不要**调用 `gh issue create` 或修改 tracker，也先不要打任何标签。
2. 运行 gate：

```sh
node "$skill_dir/scripts/jev-gate.mjs" spec \
  --draft-file "$state_dir/spec-draft.md" \
  --issue <issue 编号> \
  --state-dir "$state_dir"
```

  需求描述起点时改用 `--origin-file "$state_dir/origin.md"` 替代 `--issue`。脚本 stdout 是 JSON；不要自己猜概率或改阈值，按其中的 `decision` / `action` 行动。`ok:false` / `decision:"fallback"` 表示 Jev 不可用或响应无效，需要明确告诉用户“本次 gate 跳过”，然后按 `to-spec` 原流程继续。

3. 按 `decision` 处理：

| decision | 动作 |
| --- | --- |
| `approve` | 按 `to-spec` 第 3 步发布 spec issue 并打 `ready-for-agent`；从创建输出记录 spec issue 编号，在该 issue 上追加 verdict 评论（见下），然后进入阶段 2。 |
| `revise_spec` | 修订 `spec-draft.md`，补齐可验证的验收标准与范围边界，重新运行 gate；最多自行修订 2 次，仍不通过就展示概率并询问用户。 |
| `reconcile_intent` | 对照原始 issue 或 `origin.md` 修正偏离或额外扩大范围的内容，重新运行 gate；同样最多 2 次。 |
| `needs_human` | **停止，不创建 spec issue。** 把 `probabilities`、未决的产品/设计问题列给用户，等待决定。 |
| `confirm_with_maintainer` | **先不发布。** 展示概率与 `reason` 请用户确认；用户明确同意后才可按 `to-spec` 发布，并在 verdict 里标注 `override: user`。 |
| `fallback` | 告知用户 Jev 不可用及错误，然后按 `to-spec` 原流程继续（仍记录 gate 跳过）。 |

4. 发布 spec issue 后，追加 verdict 评论并写入 `$state_dir/verdicts.json`。评论保持精简，使用标记：

```markdown
<!-- jev-readiness:spec -->
Jev spec gate: <decision>
probabilities: <JSON>
```

  若 `fallback` 或用户 override，在评论里额外写明 `skipped` 或 `override: user`。

## 阶段 2：草拟 tickets 并运行 Jev tickets gate

1. 按 `to-tickets` 的流程，从已批准的 spec（或 spec issue）出发拆成 tracer-bullet tickets：
   - **跳过 `to-tickets` 第 4 步的人工确认拆分**；Jev tickets gate 负责判断拆分、覆盖范围和依赖边是否合理；
   - **小任务优先**：一张 ticket 只承载一个独立可验证的小交付物，目标是一个 PR 内完成实现、验证和评审；若一张 ticket 含多个可独立验收的目标，先继续拆分，不要留到 gate 失败后再拆。
   - **每张 ticket 必须有清晰边界和验收目标**：
     - `## What to build` 描述本票实现的端到端行为与范围；
     - `## Boundaries` 显式列出 `In scope` 与 `Out of scope`（以及与其他 ticket 的分工），不能只靠隐含上下文；
     - `## Acceptance criteria` 列出具体、可观测、可执行的验收项，避免“工作正常/行为正确”这类模糊描述。
   - 先不要发布任何 ticket，把草稿写入状态目录并运行 gate。
2. 把草拟好的 ticket 批次写入 `$state_dir/tickets.json`，格式：

```json
{
  "tickets": [
    {
      "key": "01",
      "title": "ticket 标题",
      "body": "按 to-tickets issue-template 写好的完整正文（含 What to build、Boundaries、Acceptance criteria 等）",
      "blocked_by": ["另一个 ticket key"]
    }
  ]
}
```

  `key` 在一批里必须唯一；`body` 是实现者在 GitHub 上最终看到的完整正文。`blocked_by` 会作为 Jev 判断依赖边是否正确（`blocking_edges_correct`）的输入，并由脚本校验引用的 ticket 存在且无环。
3. 运行一次批量 gate：

```sh
node "$skill_dir/scripts/jev-gate.mjs" tickets \
  --tickets-file "$state_dir/tickets.json" \
  --spec-file "$state_dir/spec-draft.md" \
  --state-dir "$state_dir"
```

  脚本同时判断每张 ticket（自包含、可验证、无未决产品决策、单 PR 大小、端到端切片、依赖边正确）和整批是否覆盖 spec、是否夹带 spec 之外的额外工作。若脚本非零退出（JSON 无效、依赖图有未知边/环、批次过大），修复 `tickets.json` 后重跑。
4. 按输出处理：

| 输出 | 动作 |
| --- | --- |
| `overall:"all_ready"` | Jev 已确认拆分合理且整批覆盖 spec；**不再向用户确认拆分**。直接按 `to-tickets` 第 5 步按依赖顺序发布所有 ticket（原生 blocking 关系；若来源是已有 issue 则按其规则建子 issue），给每张发布后的 issue 打 `ready-for-agent` 并追加该 ticket 的 verdict 评论；记录 issue 编号并写入 `verdicts.json`。 |
| `overall:"not_ready"` 且只有可自动修正项 | 例如 ticket `revise_or_split`，或 `batch.decision` 为 `revise_scope` / `revise_coverage`：自动修改 `tickets.json`（补 brief、继续拆/合并、修正 `blocked_by`、增补或收窄覆盖范围），重新运行 gate；最多自动迭代 2 次，不询问用户。仍不通过则停止并向用户报告。 |
| `needs_human` / `uncertain` / `confirm_with_maintainer` | **先不发布。** 展示对应概率与 `reason`，请用户/维护者决定；用户明确同意后才可继续发布，并在 verdict 评论里标注 `override: user`。 |
| `fallback` | 告知用户 Jev 不可用及错误；因为 gate 无法替代人工确认，按 `to-tickets` 原流程继续（**包含第 4 步让用户确认拆分**），并记录 gate 跳过。 |

5. 最终用中文汇报：spec issue 链接/编号、每个 ticket issue 链接/编号、各 gate 的 decision 与概率摘要、自动修订或 fallback/override 情况。**不要自动启动 fanout**；提醒用户下一步运行 `/skill:fanout <ticket 编号...>`。

## 约束

- 不修改 `.pi/git` 下的已安装 skills、不复制或重命名它们；本 skill 只读引用。
- 不修改仓库源码、不提交、不 push、不开 PR、不关闭父 issue。只执行本流程要求的 GitHub issue 创建、标签和 verdict 评论。
- spec 与 tickets 都必须按小任务拆分：每个小任务有清晰边界和可观测的验收目标；粒度或边界不清时先修订/继续拆分，不得直接发布。
- 草稿未通过 gate 时不得创建 issue 或打 `ready-for-agent`。
- Jev tickets gate 在 `all_ready` 时取代 `to-tickets` 第 4 步人工拆分确认；只有 `needs_human` / `uncertain` / `confirm_with_maintainer`、自动修订 2 次仍不通过、或 `fallback` 时才询问用户。`to-spec` 第 2 步的测试 seam 确认保留。
- 不自动调用 `/skill:fanout`，由用户决定何时派发。
- 若 `jev-gate.mjs` 以非零退出（参数/本地文件错误），修复输入后重跑；若输出 `ok:false`/`fallback`，按上表 fail-open 处理并明确告知用户。
- 草稿内容（spec、issue 正文/评论、tickets）会发送给 TypeSafe API 用于 Jev 判断；草稿中不要包含密钥或其他敏感数据，遇到疑似敏感内容先停下询问用户。
