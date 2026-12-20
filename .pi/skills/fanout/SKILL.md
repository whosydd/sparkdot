---
name: fanout
description: 开发一个或多个 GitHub issue：每个 issue 使用独立 git worktree，并在单个 Rex tab 内完成交互式 pi 实现、由控制器直接启动的两个 Pi 无头评审子进程（`pi -p`，Standards / Spec 两轴，可配置模型与思考等级）、自动修复与可配置轮次（默认 3 轮）的复查；评审 clean 后由主会话推送并创建 PR，交由 GitHub CI、Claude 最终门禁评审与自动合并，合并后处理 issue 并清理本地分支、worktree 和 tab。用于单 ticket 或多 tickets 并行开发。
disable-model-invocation: true
---

# Fanout：开发一个或多个 ticket

输入：`/skill:fanout <issue 编号...> [-r N]`。支持单个 ticket（如 `28`）或多个 ticket（如 `28 29`）；带轮数（如 `28 29 -r 5`）。全程用中文汇报，技术名词保留原文。`-r` 可选，表示最多评审轮数，默认 3；`N <= 3` 时忽略并仍用默认 3，只有 `N > 3` 才采用；`N > 20` 时提醒轮数过多并等待用户确认。参数为空时先询问 ticket 编号；调用时给出的参数即本次派发的 ticket 与轮数。

每个 ticket 只占用一个 Rex tab（window），tab 内包含该 ticket 的全部内容——交互式 pi 实现 pane、底部控制 pane；`pi` 引擎不创建评审 pane，评审由控制器在该 tab 内直接启动两个无头 `pi -p` 子进程跑 Standards / Spec 两轴（`claude` 引擎仍启动一个评审 pane）；每个 ticket 使用独立 git worktree。本地评审通过后，主会话负责推送、创建 PR 并把 PR watcher 启动在同一个底部控制 pane；合并后的本地清理也收掉这个 tab。不要为评审、回传、PR 或复查另开全局 tab。

技能目录位于 `.pi/skills/fanout`（下文用 `skill_dir` 表示其绝对路径）：模板在 `prompts/`，控制器脚本在 `scripts/`。GitHub 侧工作流与说明见 `docs/agents/ci.md`。

评审配置：读取仓库 `.pi/fanout.json`（若存在）的 `review.engine`、`review.models.{standards,spec}`、`review.thinking.{standards,spec}`；缺省值为引擎 `pi`、两轴模型均 `opencode-go/muse-ember-1.1`、两轴思考等级均 `max`。下文用 `<review_engine>`、`<standards_model>`、`<spec_model>`、`<standards_thinking>`、`<spec_thinking>` 指代这些取值。

## 0. 前置检查

- 解析参数（见上）。`-r` 规则：未提供或 `N <= 3` → `max_rounds=3`；`3 < N <= 20` → `N`；`N > 20` → 停下询问；无法解析为整数 → 停下说明 `-r` 需要整数。
- 检查命令可用：`gh`、`git`、`npm`、`jq`、`rex`、`pi`；当评审引擎是 `claude` 时还需要 `claude`。缺失就停下说明。
- 逐个确认 issue 无未关闭 blocker：
  `gh issue view <n> --json number,title,body,labels,blockedBy --jq '{number,title,labels:[.labels[].name],open_blockers:[.blockedBy.nodes[]|select(.state=="OPEN")|.number]}'`
  有 open blocker 就停下并说明，不要硬做。
- 阅读 `AGENTS.md`、`GLOSSARY.md`、`DESIGN.md`、`docs/adr/`（如存在）、`docs/agents/*`，后续措辞与提交信息沿用领域词汇。
- 确认主仓库没有已跟踪文件的未提交改动：`git status --porcelain --untracked-files=no` 为空；主仓库只作 `main` 基线，不在其中实现或提交。若工作区不干净，停下询问用户。
- 记录环境变量：
  ```sh
  repo_root=$(git rev-parse --show-toplevel)
  repo_name=$(basename "$repo_root")
  repo_slug=$(gh repo view --json nameWithOwner --jq .nameWithOwner)
  skill_dir=$(cd "$repo_root/.pi/skills/fanout" && pwd)
  main_block=$(rex whoami --json | jq -er '.block_id')
  main_window_id=$(rex whoami --json | jq -er '.window_id')
  ```
- 确认本地存在 `main` 分支，所有 worktree 都从本地 `main` 创建。

## 1. 建立独立 worktree

对参数中的第 i 个 issue（i 从 1 开始）：

1. 读取标题并生成 kebab-case slug：
   ```sh
   title=$(gh issue view "$n" --json title --jq .title)
   slug=$(printf '%s' "$title" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+//; s/-+$//' | cut -c1-40 | sed -E 's/-+$//')
   [ -n "$slug" ] || slug="issue"
   branch="feat/${n}-${slug}"
   worktree="$(dirname "$repo_root")/${repo_name}-${n}"
   ```
2. 如果 `$worktree` 路径已存在，或分支 `$branch` 已存在，停下并报告，不要覆盖或复用。
3. 创建 worktree：
   ```sh
   git -C "$repo_root" worktree add "$worktree" -b "$branch" main
   ```
4. 在所有 worktree 中**并行**运行 `npm ci`（后台 job + `wait`）；任一失败就报告并停下，不要启动对应 tab。
5. 如果 worktree 中不存在 `.pi/git`（pi 包技能缓存），从主仓库复制一份到 worktree（该目录被 `.pi/git/.gitignore` 忽略，不会提交），确保实现 pi 和评审都能读取 `.pi/git/github.com/whosydd/pi-mattpocock-skills/...`。
6. 记录每个 ticket 的绝对 worktree 路径。

### 仅当评审引擎是 `claude`：Claude Code 信任配置

用 `pi` 评审（默认 `<review_engine>`）时跳过本节。若 `<review_engine>` = `claude`，首次在 worktree 启动 Claude Code 前，把每个 worktree 写入 `~/.claude.json` 的 `projects.<worktree>.hasTrustDialogAccepted = true`（保留文件中的其他字段）。先备份一次原文件；文件不存在时创建 `{}`：

```sh
claude_json="$HOME/.claude.json"
if [ -f "$claude_json" ]; then
  cp "$claude_json" "$claude_json.bak-fanout-$(date +%Y%m%d%H%M%S)"
else
  printf '{}\n' > "$claude_json"
fi
for w in <所有 worktree 路径>; do
  tmp=$(mktemp "${TMPDIR:-/tmp}/claude-json.XXXXXX")
  jq --arg p "$w" '(.projects // {}) as $pr | .projects = ($pr + {($p): (($pr[$p] // {}) + {hasTrustDialogAccepted: true})})' "$claude_json" > "$tmp" && mv "$tmp" "$claude_json"
done
```

## 2. 每个 ticket 一个 tab（左实现 / 右评审 / 底控制）

对第 i 个 ticket（i 从 1 开始）：

- 端口约定：实现 `impl_port=$((3100 + i))`，评审 `review_port=$((3200 + i))`。
- 状态目录：`state_dir="/tmp/fanout-${repo_name}-${n}"`；启动前清空并重建：
  ```sh
  rm -rf "$state_dir"
  mkdir -p "$state_dir"
  ```
- 从 `prompts/implement.md` 渲染实现 prompt，替换 `{{TICKET}}`、`{{WORKTREE}}`、`{{BRANCH}}`、`{{IMPL_PORT}}`：
  ```sh
  sed \
    -e "s|{{TICKET}}|${n}|g" \
    -e "s|{{WORKTREE}}|${worktree}|g" \
    -e "s|{{BRANCH}}|${branch}|g" \
    -e "s|{{IMPL_PORT}}|${impl_port}|g" \
    "$skill_dir/prompts/implement.md" > "$state_dir/implement.prompt"
  ```
- 新建该 ticket 唯一的 tab（window），运行交互式 pi 实现会话，保存 `window_id` 与 `impl_block`：
  ```sh
  created=$(rex window new "ticket-${n}" -c "$worktree" --focus=false --json -- sh -c "exec pi --approve --name ticket-${n} \"\$(cat '${state_dir}/implement.prompt')\"")
  window_id=$(printf '%s' "$created" | jq -er '.window_id')
  impl_block=$(printf '%s' "$created" | jq -er '.block_ids[0]')
  ```
- 生成控制器启动脚本 `${state_dir}/run-control.sh`（路径用单引号）：
  ```sh
  #!/bin/bash
  exec bash '<skill_dir>/scripts/ticket-control.sh' \
    --ticket '<n>' --worktree '<worktree>' --branch '<branch>' \
    --impl-block '<impl_block>' --impl-port '<impl_port>' \
    --review-port '<review_port>' --state-dir '<state_dir>' \
    --notify-block '<main_block>' --max-rounds '<max_rounds>' \
    --review-engine '<review_engine>' \
    --standards-model '<standards_model>' \
    --spec-model '<spec_model>' \
    --standards-thinking '<standards_thinking>' \
    --spec-thinking '<spec_thinking>'
  ```
- 在实现 pane 下方 split 出底部控制 pane（同一 tab，占满底部宽度），保存 `control_block`：
  ```sh
  control=$(rex split -b "$impl_block" --split=below --ratio=25 --label "control-${n}" --focus=false -c "$worktree" --json -- sh -c "bash '${state_dir}/run-control.sh'; echo; exec bash")
  control_block=$(printf '%s' "$control" | jq -er '.block_ids[0]')
  ```
- 在 `${state_dir}/meta.env` 写入供主会话、watcher、closeout 使用的简单 `key=value` 元数据（不要放密钥）：
  ```sh
  cat > "${state_dir}/meta.env" <<EOF
  ticket=${n}
  repo=${repo_slug}
  branch=${branch}
  worktree=${worktree}
  window_id=${window_id}
  tab_label=ticket-${n}
  impl_block=${impl_block}
  control_block=${control_block}
  impl_port=${impl_port}
  review_port=${review_port}
  state_dir=${state_dir}
  main_block=${main_block}
  main_window_id=${main_window_id}
  review_engine=<review_engine>
  standards_model=<standards_model>
  spec_model=<spec_model>
  standards_thinking=<standards_thinking>
  spec_thinking=<spec_thinking>
  EOF
  ```
- 控制器会在首次检测到实现提交后，在 `pi` 引擎下**不创建评审 pane**，直接由底部控制 pane 启动后台无头运行器（两个独立 `pi -p` 子进程跑两轴，日志写入状态目录）；`claude` 引擎仍把单个评审 pane split 到实现 pane 右侧。不要为评审/回传/PR/循环另开任何 tab，也不要手工再建 watcher/relay。
- 记录每个 ticket：tab 名、`window_id`、分支、worktree 路径、`impl_block`、`control_block`、`state_dir`。
- 启动完所有 tab 后立即结束本轮，不要等待任何 ticket 完成；后续自动流程由各 tab 底部控制器推进。

## 3. 自动评审、修复与复查

`scripts/ticket-control.sh` 在底部控制 pane 内自动执行，行为如下：

- 每 15 秒轮询 `git -C <worktree> rev-list --count main..HEAD`；大于 0 视为实现完成，开始第 1 轮评审。等待首个提交默认 90 分钟超时，超时写 `final.txt` 并在控制 pane 报告。
- 每轮评审：`pi` 引擎关闭上一轮无头运行器的旧状态后，由控制器直接启动新的无头运行器；`claude` 引擎关闭上一轮评审 pane 并在同 tab 启动**新会话**：
  - `pi` 引擎（默认）：从 `prompts/review-standards.md` 与 `prompts/review-spec.md` 生成两个轴 prompt `${state_dir}/review-r<r>.standards.prompt` / `.spec.prompt`（r >= 2 时各自动追加复查段落并引用上一轮本轴报告），并渲染无头运行脚本 `${state_dir}/run-review-r<r>.sh`。控制器直接从底部控制 pane 执行 `nohup bash '…/run-review-r<r>.sh' > "${state_dir}/review-r<r>.runner.log" 2>&1 < /dev/null &`（记录 `runner.pid`），不启动任何评审会话/pane，也不使用协调模型。运行器在后台用 `env -u REX_BLOCK -u REX_SESSION pi -p --approve --no-session --no-extensions --no-mcp --exclude-tools edit --model '<轴模型>' --thinking '<轴思考等级>' "<prompt>"` 并行启动两个独立的无头 pi 子进程，普通无头输出分别写入 `${state_dir}/review-r<r>.{standards,spec}.headless.log`；两个子进程各自读取 matt code-review skill、只执行自己的轴，把本轴报告写到 `${state_dir}/review-r<r>.<axis>.md`（最后一行 `FINDINGS: <本轴未解决数>`）。运行器验证两个子进程 exit code、报告存在且含 `FINDINGS` 后写 `${state_dir}/review-r<r>.headless.done`；失败或超时则终止子进程并写 `${state_dir}/review-r<r>.headless.error`。控制器等待 done/error（期间每 30 秒在控制 pane 输出第 r/max 轮进度、已等待时间及两轴是否已写出报告）；done 后合并两轴报告为 `${state_dir}/review-r<r>.md`（`## Standards` + `## Spec` + 最后一行 `FINDINGS: <两轴之和>`），再解析最后一行；error 以 `error-headless-review` 终止并报告，不触发修复。
  - `claude` 引擎：基于 `prompts/review-claude.md` 生成 `${state_dir}/review-r<r>.prompt`，用 `exec claude --dangerously-skip-permissions "$(cat '<prompt>')"` 在实现 pane 右侧启动单个评审 pane，Claude Code 用原生 subagent 并行两轴并直接写 `${state_dir}/review-r<r>.md`。
  - 每轮都是新会话，不用 `--continue`/`--resume`。
- `FINDINGS: 0`（开发完成且审查没问题）→ 控制器在 worktree 内执行**提交 PR 前最终验证**：只跑一次全量 `npx playwright test --config playwright.local.config.ts`（使用实现阶段生成的独立端口未跟踪配置；完整输出写 `${state_dir}/final-test.log`）。通过才写 `final.txt` 和 `done`，并通过 `rex send --submit -b <notify_block>` 向主会话发送 `[fanout] ticket #<n> ... status=clean` 消息（包含分支、worktree、报告、状态文件、meta 路径）；失败写 `status=failed-final-test`（记录 `final_test_log=` 并在控制 pane 打印日志尾部），通知主会话但不推送、不开 PR。实现/修复/复查轮次都不再运行全量 Playwright（只跑 `npx tsc --noEmit` 与必要的针对性检查）；CI `verify` 仍会再跑全量。主会话收到 clean 后进入第 4 节 PR 流程。
- `FINDINGS > 0` 且轮次小于 `max_rounds` → 基于 `prompts/fix.md` 生成 `${state_dir}/fix-r<r>.md`，用 `rex send --submit -b <impl_block>` 通知实现 pane 立即读取并处理；等 `${state_dir}/fix-r<r>.done` 或分支出现新提交后进入下一轮。达到 `max_rounds` 轮仍有发现 → 停止并交给人处理，不自动无限循环。
- 报告超时/缺失、无头评审失败（`error-headless-review`）、最终 Playwright 测试失败（`failed-final-test`）、缺少 `FINDINGS` 行、启动评审失败、发送修复失败等情况：不触发修复，写 `final.txt` 并在控制 pane 报告。
- 所有终态（clean、unresolved、failed-final-test、timeout-*、error-*）都会向主会话发送 `[fanout] ticket #<n> 状态=<status> ...` 通知；非 clean 状态由主会话向用户报告问题，不要自行重开评审循环。
- 结束时控制器写 `${state_dir}/final.txt`（`ticket=`、`status=`、`rounds=`、`report=`、`final_test_log=`（若执行过最终验证）、`findings=`、`branch=`、`worktree=`、`state_dir=`、`impl_block=`、`impl_port=`、`review_port=`、`review_block=`，并从 `meta.env` 带入 `window_id=`、`tab_label=`、`control_block=`、`main_block=`、`main_window_id=`、`repo=`），touch `${state_dir}/done`，并在控制 pane 打印最终结论及报告前 60 行。每轮报告文件都保留在 `${state_dir}/review-r<r>.md`，最终验证完整日志在 `${state_dir}/final-test.log`。控制器退出后 `run-control.sh` 会让底部控制 pane 回到交互式 bash，后续 PR watcher 复用它。

评审 prompt 模板已包含的关键约束：

- 使用 matt `code-review` skill：`.pi/git/github.com/whosydd/pi-mattpocock-skills/skills/engineering/code-review/SKILL.md`；固定点为 `main`（`git diff main...HEAD`、`git log main..HEAD --oneline`）。不修改该 skill：pi 引擎下，skill 第 4 步的两个并行子 agent 是控制器直接启动的两个独立无头 `pi -p` 子进程（各跑单轴模板 `review-standards.md` / `review-spec.md`）。
- Spec 取自 `gh issue view <n>` 全文；Standards 取自 `AGENTS.md`、`GLOSSARY.md`、`DESIGN.md`、`docs/agents/*`、skill 里的 smell baseline，以及 `.pi/git/github.com/multica-ai/andrej-karpathy-skills/skills/karpathy-guidelines/SKILL.md`。
- 输出 `## Standards` 与 `## Spec` 两节，引用文件与 hunk，结尾一行给两轴发现数量和最严重问题；`FINDINGS:` 统计当前仍未解决问题总数。
- 实现/修复会话只跑 `npx tsc --noEmit` 与必要的针对性检查，不跑全量 Playwright；控制器在所有评审完成（`FINDINGS: 0`）后、提交 PR 前统一跑一次全量 `npx playwright test --config playwright.local.config.ts`（CI 的 `verify` 还会再跑）。评审默认静态阅读为主，仅在需要实证具体行为时最多跑单个相关测试文件，用独立端口 `review_port` 与未跟踪的 `playwright.review.config.ts`。
- 只读：禁止改源码、`git commit`、`git push`、开或合并 PR；只在当前 worktree 操作，`main` 只是 diff 基线，禁止 `cd` 主仓库，需要基线用 `git show main:<path>`。

脚本注意事项（已处理，修改时保持）：

- 兼容 macOS 自带 bash 3.2：不使用 `declare -A`；变量紧邻中文标点或非 ASCII 字符时写成 `${var}`。
- `claude` 引擎的评审 pane 使用 `--keep-open`，进程退出后保留输出供查看；`pi` 引擎没有评审 pane（输出看控制器进度日志与各轴 `headless.log`）。
- 修复完成优先看分支新提交，`fix-r<r>.done` 标记兜底；发送前会清掉旧标记。
- 报告文件、prompt/运行器文件名由控制器统一生成（pi 引擎的轴文件为 `review-r<r>.<axis>.{prompt,md,headless.log}`、运行器 `run-review-r<r>.sh`、完成/失败标记 `review-r<r>.headless.{done,error}`，合并报告为 `review-r<r>.md`），不要在技能文档外另写一套命名。
- 无头评审进度直接显示在底部控制 pane：每 30 秒输出轮次、已等待时间及 Standards/Spec 是否已写出报告；同时保留在 `${state_dir}/control.log`，各轴完整普通无头输出在 `${state_dir}/review-r<r>.<axis>.headless.log`。
- `final.txt` 里 `review_block` 仅 `claude` 引擎记录（pi 引擎没有评审 pane，该字段为空）；pi 引擎也不记录 `review_block_standards` / `review_block_spec`。

## 4. 主会话：PR 提交、GitHub 最终门禁与本地 closeout

本节授权范围仅限 fanout 流程：`status=clean` 时自动 push/open PR/开启 auto-merge；收到合并通知后自动 closeout；仍禁止 force-push、`--admin` 绕过检查、部署、关闭无关 issue。

### 4.1 收到 `status=clean`：推送分支并创建 PR

1. 读取 `${state_dir}/final.txt`、`${state_dir}/meta.env`、`${state_dir}/review-r<rounds>.md`，确认 `status=clean` 且 `findings=0`，并确认 `${state_dir}/final-test.log` 是控制器最终验证通过的日志（记录于 `final_test_log=`）；不一致就报告并停止。
2. 检查 worktree 是否可推送：
   ```sh
   git -C "$worktree" status --porcelain
   git -C "$worktree" log --oneline main..HEAD
   ```
   允许未跟踪文件仅有 `playwright.local.config.ts`、`playwright.review.config.ts`（实现/评审辅助配置）；有已跟踪改动或其他未跟踪文件就向用户报告并停止，不要提交或推送它们。
3. 推送分支（禁止 force-push）：
   ```sh
   git -C "$worktree" push -u origin "$branch"
   ```
4. 阅读 `.pi/git/github.com/whosydd/pi-mattpocock-skills/skills/engineering/pr/SKILL.md`，把 PR body 写入 `${state_dir}/pr-body.md`；必须包含 `Closes #<n>`、`## Summary`、`## Evidence`、`## Merge Danger`；Evidence 引用本地评审报告、`final-test.log` 的提交前全量 Playwright 结果与 `verify` 会跑的验证，不要编造。PR 标题用英文 conventional commit 风格（type + subject）：
   ```sh
   gh pr create --repo "$repo" --base main --head "$branch" \
     --title "<type>(scope): ..." --body-file "${state_dir}/pr-body.md"
   pr_number=$(gh pr view "$branch" --repo "$repo" --json number --jq .number)
   pr_url=$(gh pr view "$pr_number" --repo "$repo" --json url --jq .url)
   printf 'pr=%s\npr_url=%s\n' "$pr_number" "$pr_url" >> "${state_dir}/meta.env"
   ```
5. 开启 auto-merge（必须通过 PR 规则，不允许 `--admin`）：
   ```sh
   gh pr merge "$pr_number" --repo "$repo" --auto --squash
   ```
   若失败，向用户报告原因并停止；不要强制合并。
6. 在同一个底部控制 pane 启动 PR watcher（控制器已退出回到 bash）：
   ```sh
   rex send --submit -b "$control_block" \
     "bash '<skill_dir>/scripts/pr-watch.sh' --ticket '${n}' --repo '${repo}' --pr '${pr_number}' --branch '${branch}' --worktree '${worktree}' --state-dir '${state_dir}' --notify-block '${main_block}'"
   ```
   若 `rex send` 失败，向用户报告并说明 watcher 未启动。watcher 全量事件写入 `${state_dir}/pr-events.log`；最新 Claude 最终门禁评论另存 `${state_dir}/pr-watch/last-claude-review.md`。
7. 向用户汇报 PR URL、分支、auto-merge 已开启、watcher 已启动，然后立即结束本轮。**主会话任何阶段都不要阻塞**：不要 `sleep`、不要 `gh run watch` / `gh pr checks --watch`、不要轮询 PR/CI；进度看 GitHub Actions 实时日志（见 4.2），失败或合并由 watcher 通过 `rex send` 发 `[pr]` 通知主会话后再行动。

### 4.2 GitHub 侧自动化（由仓库工作流执行）

- `verify`：`npm ci`、`npm run lint`、`npm run format:check`、`npm run build`、`npm run typecheck`、Playwright Chromium 全量测试；required check。
- `claude-review`：**差异化最终门禁**，不是本地两轴评审的重复。使用 `.github/claude-review-prompt.md` 做单次只读“最终状态”检查（最终 diff 范围、残留文件/生成物、高风险集成改动、验证声明与测试匹配、明显阻塞缺陷）；同一模型也可以，但 prompt 与深度不同。Claude Code CLI 通过 `ANTHROPIC_API_KEY` Secret 和可选 `ANTHROPIC_BASE_URL`、`CLAUDE_REVIEW_MODEL`、`CLAUDE_REVIEW_EFFORT`（默认 `max`；变量或同名 Secret 均可）运行；只读工具 `Read/Grep/Glob`。工作流以 `stream-json` 实时把进度打印到 Actions step 日志（初始化、工具调用、每 10 秒心跳与生成字符数），并保存 `claude-stream.jsonl` 供下载；用户打开 PR 的 `claude-review` check 链接即可看到实时情况，不必让主会话轮询。报告以 sticky 评论 `<!-- dispatch-claude-review -->` 更新，`FINDINGS: 0` 才通过；有阻塞发现或运行失败则 job 失败，阻断自动合并。
- 自动合并：main ruleset 需要 `verify` 与 `claude-review` 两个必需检查通过且无未解决线程；仓库开启 `allow_auto_merge`。GitHub 用 squash 合并，并在合并后自动删除远端分支。
- `PR closeout`：`pull_request.closed` 且已合并时，幂等关闭 PR 关联 issue、留下合并 commit 指针评论并移除队列标签（`needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`）。Secret/变量配置与本地初始化见 `docs/agents/ci.md`。

### 4.3 处理 `[pr]` / `[pr-fix]` 通知（watcher 或实现 pane 发到主会话）

先读取 `${state_dir}/pr-events.log` 末尾；需要时运行 `gh pr view "$pr_number" --repo "$repo" --comments`、`gh pr checks "$pr_number" --repo "$repo"`。按事件处理并尽快结束本轮，不要阻塞等待下一次 watcher 事件：

- **检查失败 / CHANGES_REQUESTED / 冲突**：
  1. 向用户简要报告失败项、PR URL 和报告路径。
  2. 用脚本渲染修复指令：
     ```sh
     fix_prompt="${state_dir}/pr-fix-$(date +%s).md"
     bash '<skill_dir>/scripts/render-pr-fix.sh' \
       --ticket "$n" --worktree "$worktree" --branch "$branch" \
       --pr "$pr_number" --pr-url "$pr_url" --repo "$repo" \
       --impl-port "$impl_port" --reason "<简短失败原因>" \
       --events-log "${state_dir}/pr-events.log" \
       --review-report "${state_dir}/pr-watch/last-claude-review.md" \
       --notify-block "$main_block" \
       > "$fix_prompt"
     ```
     把文件发给实现 pane：
     ```sh
     rex send --submit -b "$impl_block" "GitHub 侧需要修复。请立即读取并严格执行 ${fix_prompt}；完成后按其中要求提交，不要 push。"
     ```
     若发送失败，向用户报告，不要改由主会话直接改代码（除非用户明确要求）。
  3. 实现 pane 完成后会发送 `[pr-fix]` 完成通知（即使没有产生新提交）；收到后按下一条处理。
- **`[pr-fix]` 完成通知（实现 pane 发到主会话）**：
  1. 读取实现 pane 的汇报；需要时读取相关报告与 `${state_dir}/pr-events.log`。
  2. 若汇报新增了提交：按下面“本地分支有新提交”执行 push 并确认 auto-merge。
  3. 若确认无需改动（例如既有 flaky）：不要制造空提交；用 `gh run rerun <run-id> --failed` 重跑失败 job，并向用户报告原因与结果；无法重跑时报告阻塞原因。
- **本地分支有新提交（尚未推送）**：
  1. 检查 `git -C "$worktree" status --porcelain`（允许上述两个本地配置）和 `git -C "$worktree" log --oneline origin/main..HEAD`（或 `main..HEAD`）。
  2. `git -C "$worktree" push origin "$branch"`（禁止 force-push）。
  3. 若 watcher 报告 auto-merge 未启用，重新运行 `gh pr merge "$pr_number" --repo "$repo" --auto --squash`；若失败报告原因。
  4. 向用户报告 PR 已更新，结束本轮；GitHub 自动重跑 `verify` 与 `claude-review`。
- **未启用 auto-merge**：运行 `gh pr merge "$pr_number" --repo "$repo" --auto --squash` 并向用户报告结果；失败则报告阻塞原因。
- **已合并**：
  1. 运行：
     ```sh
     bash '<skill_dir>/scripts/pr-closeout.sh' --repo "$repo" --pr "$pr_number" --state-dir "$state_dir"
     ```
     脚本会幂等调用共享 issue closeout（补评论/关闭/清队列标签）、同步 main、检查 worktree 是否干净、移除允许的本地辅助配置、关闭 ticket Rex window、删除本地已合并分支与残留远端分支，并写 `${state_dir}/closeout.txt`。
  2. 读取 `${state_dir}/closeout.txt`，向用户汇报：合并 commit、issue 最终状态与标签、main 是否同步、worktree/本地分支/远端分支/tab 是否清理完成，以及 `blockers`（若有）。有 blocker 时不要盲目重跑破坏性步骤，交给用户处理。
- **已关闭但未合并**：向用户报告 PR URL 与状态；保留 worktree、分支和 tab，等待用户决定。

### 4.4 非 clean 的本地终态

收到 `[fanout] ticket #<n> 状态=<status>`（`timeout-*`、`error-*`、`unresolved`、`failed-final-test`）时：读取 `${state_dir}/final.txt` 与报告，向用户报告状态、未解决项与文件路径（`failed-final-test` 时同时给出 `${state_dir}/final-test.log` 的失败信息）；不要推送、不要开 PR、不要自行重开评审循环。

## 5. 按用户要求汇总与边界

- 启动完所有 ticket 的 tab 后，**立即**向用户汇报启动表并结束本轮：每个 issue 一行，包含 tab 名、分支、worktree 路径、`impl_block`、`control_block`、`state_dir`。不要等待 `${state_dir}/done`、不要 sleep/轮询、不要用阻塞式命令等待任何 ticket 完成；主会话必须能继续处理其他任务。
- 只有用户之后明确要求汇总或查看进度时，才读取各 ticket 的 `${state_dir}/done`、`final.txt`、`meta.env`、`pr-events.log`、`closeout.txt` 和报告，按 issue 汇报：
  - 本地开发：读 `final.txt` 与报告 `${state_dir}/review-r<r>.md`（`r` 取 `final.txt` 的 `rounds`），汇总 `## Standards` / `## Spec` 每条发现、严重度、建议改法、是否阻塞合并；说明 `done` 尚不存在时引用 `control.log` 最近进度。
  - PR 阶段：报告 PR 链接、`verify` / `claude-review` 状态、`pr-events.log` 最近事件、是否已 auto-merge。
  - 已完成 closeout：读 `closeout.txt` 汇总清理与 issue 结果。
  - 非 clean 状态：列出 `final.txt` 状态、未解决项和报告路径，交给人决定；不要自行重开评审循环。
- 冲突面提醒：多个 worktree 同时修改 `package.json` / `README.md` / `cloudflare.config.ts` 等共享文件时，按依赖顺序逐个开 PR 并 rebase/merge main；不要 force-push。
- 按用户要求汇总时，最终报告格式：每个 issue 一行，含 tab 名、分支、worktree 路径、实现 block ID、最近评审 block ID、PR 链接（如有）、当前状态；最后给一行整体结论。