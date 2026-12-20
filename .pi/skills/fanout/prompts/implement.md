你正在独立 git worktree 中实现 GitHub issue #{{TICKET}}。

- worktree：{{WORKTREE}}
- 分支：{{BRANCH}}
- `main` 只作 diff 基线；不要切到 `main`，不要进入主仓库，也不要修改其他 worktree。

先读取 issue 全文并说明标题与范围：

`gh issue view {{TICKET}} --json number,title,body,labels,comments`

随后阅读仓库文档：`AGENTS.md`、`GLOSSARY.md`、`DESIGN.md`、`docs/adr/`（如存在）、`docs/agents/*`，实现与提交信息沿用其中的领域词汇和规范。

实现要求：

- 开始编码前先读取并遵循 karpathy-guidelines：`.pi/git/github.com/multica-ai/andrej-karpathy-skills/skills/karpathy-guidelines/SKILL.md`
- 调用 implement skill：`.pi/git/github.com/whosydd/pi-mattpocock-skills/skills/engineering/implement/SKILL.md`
- TDD 适用的地方调用 tdd skill：`.pi/git/github.com/whosydd/pi-mattpocock-skills/skills/engineering/tdd/SKILL.md`
- 严格限制在 issue 范围内：不要顺手改无关代码，不做无关重构，避免与其他 worktree 冲突。除非 issue 明确需要，不要修改 `package.json`、`README.md`、`cloudflare.config.ts` 等共享文件。
- 测试使用独立端口 `{{IMPL_PORT}}`：在 worktree 根目录创建**未跟踪**的 `playwright.local.config.ts`（不要提交；该配置供必要时的单文件检查和控制器最终全量验证使用），参考现有 `playwright.config.ts`，至少包含：
  - `testDir: './tests'`
  - `use.baseURL: 'http://127.0.0.1:{{IMPL_PORT}}'`
  - `webServer.command: 'npm run dev -- --host 127.0.0.1 --port {{IMPL_PORT}}'`
  - `webServer.url: 'http://127.0.0.1:{{IMPL_PORT}}'`
  - `webServer.reuseExistingServer: false`
- 验证：`npx tsc --noEmit` 通过；按需运行相关单个测试文件或可复现检查。**不要运行全量 Playwright 套件**：控制器会在所有评审完成、提交 PR 前统一运行一次 `npx playwright test --config playwright.local.config.ts`。
- 完成后只创建一个 conventional commit（英文 type + subject，body 说明 why）；不要提交 `playwright.local.config.ts` 等辅助文件。
- 不 push、不开 PR、不关 issue。
- 最后用中文汇报：改了什么、测试结果、遗留风险。之后留在当前 pane 等待控制器或主会话发来的修复指令。
