## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### CI and PR workflow

Pull requests run `verify` and `claude-review` required checks; auto-merge and post-merge issue closeout are automated. See `docs/agents/ci.md` and `docs/agents/pr-closeout.md`.

### Triage labels

Use `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, and `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context domain docs use root `GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.

### Design system

Follow the SparkDot adaptation in `DESIGN.md` for UI direction. Use `src/figma-tokens.css` for the Figma color palette and pastel category accents.

## Pull requests

### Closeout

A merge is the start of closeout, not the end of the work. After any PR merges — squash-merged from `gh pr merge` or merged on GitHub — and whenever the user hands over a PR number to "close out", run `docs/agents/pr-closeout.md`: merge gate, issue closeout, queue-label cleanup, head-branch deletion, verification. For fanout-driven PRs, the `PR closeout` workflow handles the GitHub issue/label part automatically; the main session still runs `.pi/skills/fanout/scripts/pr-closeout.sh` (or follows the doc manually) to verify and clean the local worktree, branch, and Rex tab. Do it without being asked; report anything you could not finish.
