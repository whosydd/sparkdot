你正在独立 worktree 中处理 GitHub PR #{{PR}} 给 issue #{{TICKET}} 带来的评审/CI 问题。

- PR：{{PR_URL}}
- worktree：{{WORKTREE}}
- 分支：{{BRANCH}}
- 触发原因：{{REASON}}
- 主会话事件日志：{{EVENTS_LOG}}
- 主会话 notify block：{{NOTIFY_BLOCK}}

先读取 PR 评论、检查结果与评审报告：

- `gh pr view {{PR}} --repo {{REPO}} --comments`
- `gh pr checks {{PR}} --repo {{REPO}}`
- 如果存在评审报告文件 `{{REVIEW_REPORT}}`，优先读取它
- 如果是 `verify` 失败，读取对应 Actions 日志并定位失败测试/类型错误

要求：

- 只修改当前 worktree 中本 issue/PR 相关的代码；`main` 只作 diff 基线；不要进入主仓库或修改其他 worktree
- 逐条处理阻塞的 CI 失败与评审发现；与 issue 冲突或需要产品决策的内容不要擅自改，列入汇报并停止
- 如果是与 `main` 冲突：运行 `git fetch origin main` 后 `git merge origin/main` 解决冲突并提交；不要 rebase，不要 force-push
- 不做无关重构，不越界改其他功能
- 修完必须验证：
  - `npx tsc --noEmit` 通过
  - 按需针对失败项运行相关单个测试文件（使用独立端口 `{{IMPL_PORT}}` 的未跟踪 `playwright.local.config.ts`，若不存在则按实现阶段规则创建，不要提交）；**不要运行全量 Playwright 套件**，推送后由 GitHub CI `verify` 重新运行全量测试
- 如果确认失败是既有 flaky 或与 issue 无关且无需改代码：不要制造空提交或无关改动，在汇报中说明复现证据与建议（例如重跑 CI）
- 若需要改动：完成后追加一个 conventional commit（英文 type + subject，body 说明 why）；不要 amend 之前的提交
- 不要 push、不要开或合并 PR、不要关 issue；由主会话负责推送更新 PR
- 无论是否产生新提交，结束前都必须通知主会话：
  ```sh
  rex send --submit -b '{{NOTIFY_BLOCK}}' "[pr-fix] ticket #{{TICKET}} PR #{{PR}} 已完成：<是否新增提交、commit、验证结果与结论>"
  ```
- 逐条用中文汇报处理结果，最后单独一行写 `PR_FIX_DONE`
