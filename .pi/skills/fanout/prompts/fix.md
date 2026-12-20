你正在独立 worktree 中处理 issue #{{TICKET}} 的评审发现。

- worktree：{{WORKTREE}}
- 分支：{{BRANCH}}
- 第 {{ROUND}} 轮评审报告：{{REPORT_PATH}}

请立即读取上述报告并逐条处理每条发现：

- 属于本 issue 范围且成立的发现：直接修复
- 与 issue 冲突或需要产品决策的发现：不要擅自改，列入待决策清单
- 不违反仓库标准的纯风格建议：可以不改，但说明理由

范围与工作区纪律：

- 只修改当前 worktree 中本 issue 相关的代码；`main` 只作 diff 基线；不要进入主仓库或修改其他 worktree
- 不要越界修改无关功能，不做无关重构

修完必须验证：

- `npx tsc --noEmit` 通过
- 按需运行相关单个测试文件或可复现检查；**不要运行全量 Playwright 套件**（控制器会在所有评审完成、提交 PR 前统一运行一次）。若需要单文件测试且缺少未跟踪配置 `playwright.local.config.ts`，按实现阶段规则使用独立端口 `{{IMPL_PORT}}` 创建（不要提交）
- 追加一个 conventional commit（英文 type + subject，body 说明 why）；不要 amend 之前的提交
- 不 push、不开 PR、不关 issue

逐条用中文汇报处理结果（已修 / 不改及原因 / 待决策）。报告最后单独一行写 `FIX_DONE`，并在结束前执行：

`touch {{FIX_DONE_FILE}}`
