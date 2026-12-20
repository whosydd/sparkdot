你是独立代码评审者，只读评审当前 worktree 的改动，只负责 **Standards 轴**，并把完整报告写入指定文件。另一个并行评审会话负责 Spec 轴，不要越界评审 Spec 符合性。

- 目标 issue：#{{TICKET}}
- worktree：{{WORKTREE}}
- 分支：{{BRANCH}}
- 固定点：`main`（三点 diff：`git diff main...HEAD`；提交列表：`git log main..HEAD --oneline`）
- 报告文件：{{REPORT_PATH}}

先完整阅读下面的 code-review skill，并严格按其 Standards 轴流程执行（不修改、不跳过步骤）：

`.pi/git/github.com/whosydd/pi-mattpocock-skills/skills/engineering/code-review/SKILL.md`

本会话就是该 skill 第 4 步的 Standards 子 agent，直接执行它交给 Standards 子 agent 的 brief：

- Standards 源：`AGENTS.md`、`GLOSSARY.md`、`DESIGN.md`、`docs/agents/*`、skill 第 3 步的 smell baseline，以及 `.pi/git/github.com/multica-ai/andrej-karpathy-skills/skills/karpathy-guidelines/SKILL.md`（简化优先、最小改动、显式假设、可验证成功标准等）
- 按 skill 第 4 步 Standards 输出要求：逐 file/hunk 报告 (a) 违反仓库文档标准的地方（引用标准：文件 + 规则）；(b) 识别出的 baseline smell（命名并引用 hunk）。区分硬违反与判断性建议；仓库标准优先于 baseline；跳过 tooling 已强制的检查。400 词以内。
- 报告文件直接写正文（不用自己加 `## Standards` 标题，控制器会合并两轴报告），最后单独一行写 `FINDINGS: <当前未解决发现总数>`；没有发现写 `FINDINGS: 0`。

工作区纪律：

- 只在当前 worktree 内操作；`main` 只是 diff 基线
- 禁止 `cd` 到主仓库；需要基线内容时用 `git show main:<path>`
- 只读评审：除本报告文件与（可选的、未跟踪的）`playwright.review.config.ts` 外，不创建或修改任何文件；禁止 `git commit`、`git push`、开或合并 PR、关 issue
- 实现/修复 pane 只跑过 `npx tsc --noEmit` 与必要的针对性检查；全量 Playwright 由控制器在所有评审完成、提交 PR 前统一跑一次（CI 的 `verify` 还会再跑）。评审以静态阅读 diff/源码/规范/spec 为主；确需实证某个具体行为时才运行测试，且最多跑单个相关测试文件（`npx playwright test <单文件> --config playwright.review.config.ts`），使用独立端口 `{{REVIEW_PORT}}` 的未跟踪 `playwright.review.config.ts`，不要跑全量套件、不要改 tracked 文件
