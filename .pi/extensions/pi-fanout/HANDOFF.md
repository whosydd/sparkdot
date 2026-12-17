<!-- fanout-handoff -->
## Fanout 通知处理（仅收到 [fanout] / [pr] 消息时需要）

先读通知里的 `state_dir`、`meta.env`、`final.txt`（`meta.env` 有 ticket / reason / worktree / branch / window_id / impl_block / control_block / main_block / state_dir 等；`repo` 也在里面）。

### `[fanout] ticket #<n> ... status=clean`

1. 读 `<state_dir>/final.txt`、`<state_dir>/meta.env`、`<state_dir>/review-r<rounds>.md`，确认 `status=clean` 且 `findings=0`；不一致就报告并停止。
2. `git -C <worktree> status --porcelain` 只允许未跟踪的 `playwright.local.config.ts` / `playwright.review.config.ts`；有已跟踪改动或其它未跟踪文件就向用户报告并停止。
3. `git -C <worktree> push -u origin <branch>`（禁止 force-push）。
4. 阅读 `.pi/git/github.com/whosydd/pi-mattpocock-skills/skills/engineering/pr/SKILL.md`，把 PR body 写到 `<state_dir>/pr-body.md`（必须含 `Closes #<n>`、`## Summary`、`## Evidence`、`## Merge Danger`，Evidence 引用本地评审报告/实现/测试与 `verify`，不要编造），英文 conventional commit 风格标题：
   `gh pr create --repo <repo> --base main --head <branch> --title "<type>(scope): ..." --body-file <state_dir>/pr-body.md`
   然后用 `gh pr view <branch> --repo <repo> --json number --jq .number` 和 `--json url --jq .url` 拿到 `pr_number` / `pr_url`，把 `pr=<n>` 与 `pr_url=<url>` 追加到 `<state_dir>/meta.env`。
5. 开启 `gh pr merge <pr_number> --repo <repo> --auto --squash`；失败就向用户报告原因并停止，不要强制合并。
6. 在底部控制 pane 启动 watcher（用 `rex send --submit -b <control_block> "bash '{{FANOUT_DIR}}/scripts/pr-watch.sh' --ticket '<n>' --repo '<repo>' --pr '<pr_number>' --branch '<branch>' --worktree '<worktree>' --state-dir '<state_dir>' --notify-block '<main_block>'"`）。
7. 向用户汇报 PR URL、分支、auto-merge 已开启、watcher 已启动，然后立即结束本轮；不要 `sleep`、不要 `gh run watch` / `gh pr checks --watch`、不要轮询 PR/CI。

### `[fanout] ticket #<n> ... status=<非 clean>`

读 `<state_dir>/final.txt` 与报告，向用户报告状态、未解决项与文件路径；不要推送、不要开 PR、不要自行重开评审循环、不要清 worktree。等用户手动处理（换模型重审时：改 `<state_dir>/run-control.sh` 里的 `--standards-model` / `--spec-model` / `--*-thinking` 后在控制 pane 重跑 `bash <state_dir>/run-control.sh`）。

### `[pr] ticket #<n> ...` 通知

先读 `<state_dir>/pr-events.log` 末尾；需要时 `gh pr view <pr> --repo <repo> --comments`、`gh pr checks <pr> --repo <repo>`；尽快处理完结束本轮，不要阻塞等待下一条。

- **检查失败 / CHANGES_REQUESTED / 冲突**：向用户简报；然后
  `fix_prompt=<state_dir>/pr-fix-$(date +%s).md`
  `bash '{{FANOUT_DIR}}/scripts/render-pr-fix.sh' --ticket <n> --worktree <worktree> --branch <branch> --pr <pr_number> --pr-url <url> --repo <repo> --impl-port <impl_port> --reason "<简短原因>" --events-log <state_dir>/pr-events.log --review-report <state_dir>/pr-watch/last-claude-review.md > "$fix_prompt"`
  `rex send --submit -b <impl_block> "GitHub 侧需要修复。请立即读取并严格执行 ${fix_prompt}；完成后按其中要求提交，不要 push。"`
  发送失败就报告，不要改由主会话直接改代码。
- **本地分支有新提交（尚未推送）**：检查 `git -C <worktree> status --porcelain` 与 `git -C <worktree> log --oneline origin/main..HEAD`；`git -C <worktree> push origin <branch>`；若 watcher 说 auto-merge 未启用，重跑 `gh pr merge <pr_number> --repo <repo> --auto --squash`；向用户报告 PR 已更新。
- **未启用 auto-merge**：`gh pr merge <pr_number> --repo <repo> --auto --squash` 并报告结果。
- **已合并**：`bash '{{FANOUT_DIR}}/scripts/pr-closeout.sh' --repo <repo> --pr <pr_number> --state-dir <state_dir>`，读 `<state_dir>/closeout.txt` 向用户汇报：合并 commit、issue 状态与标签、main 同步、worktree/本地分支/远端分支/tab 清理结果、`blockers`（若有，不要盲目重跑破坏性步骤）。
- **已关闭但未合并**：报告 PR URL 与状态；保留 worktree、分支和 tab，等用户决定。
