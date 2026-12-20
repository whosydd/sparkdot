# Fanout, PR CI, auto-merge, and closeout

This repo's issue-to-merged-PR workflow spans the local `fanout` skill (`.pi/skills/fanout`) and GitHub Actions. GitHub is the gate for the final pushed state; the local main session stays responsible for pushing, routing failures back to the ticket's implementation pane, and cleaning up local resources.

## Flow

1. `/skill:fanout <issue...>` creates one worktree and one Rex tab per ticket, runs the local pi implementer and multi-round two-axis review loop (pi two-axis by default, Claude Code optional), and reports terminal states to the main session via `[fanout]` messages.
2. When a dispatch reaches `status=clean`, the **main session** verifies the worktree, pushes the branch, opens the PR with `Closes #<issue>`, enables GitHub auto-merge (`--auto --squash`), starts `pr-watch.sh` in the same ticket's control pane, and reports the PR link.
3. GitHub Actions runs on every same-repo PR:
   - `CI` / `verify`: `npm ci`, `npm run lint`, `npm run format:check`, `npm run build`, `npm run typecheck`, full Playwright suite.
   - `Claude PR review` / `claude-review`: final-state gate (see below).
4. When required checks pass and no review thread is unresolved, GitHub auto-merges (squash). The repo's `delete_branch_on_merge` removes the remote head branch.
5. The `PR closeout` workflow closes linked issues, leaves the merge-commit pointer comment, and removes work-queue labels.
6. Locally, `pr-watch.sh` reports the merge to the main session. The main session runs `pr-closeout.sh`, which idempotently repeats the issue closeout, syncs `main`, removes the worktree, deletes local/remote branches, and closes the ticket's Rex tab.

## Local vs PR review: why both

- **Local fanout review** is the deep authoring loop: multiple rounds, Standards + Spec two-axis review through the unmodified matt `code-review` skill (its two parallel sub-agents run as two headless `pi -p` processes launched directly by the controller; no review pane, with periodic progress in the control pane), fix relay, and one final full Playwright validation in the worktree after reviews pass and before the PR opens. It owns correctness before the PR exists.
- **GitHub PR review** is intentionally **not** the same prompt. It is a single read-only final-state gate focused on final diff scope, leftover local/generated files, high-risk integration surfaces, evidence/claims, and obvious blocking defects. It also enforces an independent merge gate on the exact pushed commit and re-runs when post-PR fixes add commits.
- If both stages use the same model, their bug-finding overlap is high; the PR gate is kept lean and non-duplicative. `CLAUDE_REVIEW_MODEL` (repository variable or secret) can point at a different model for cross-model review; this repo currently sets it to `muse-ember-1.1` at `max` effort via Secrets. Non-blocking suggestions are allowed in the report but do not count toward `FINDINGS`.

## Workflows and scripts

| File | Purpose |
| --- | --- |
| `.github/workflows/ci.yml` | Required `verify` job: lint, format check, Worker build, typecheck, Playwright tests. |
| `.github/workflows/claude-review.yml` | Required `claude-review` job: runs Claude Code CLI read-only, publishes a sticky PR comment. |
| `.github/workflows/pr-closeout.yml` | On merged PR: runs `.github/scripts/closeout-issues.sh`. |
| `.github/claude-review-prompt.md` | Differentiated final-state review prompt. |
| `.github/scripts/prepare-claude-review.sh` | Builds PR + linked-issue + diff context with the read-only PR metadata step. |
| `.github/scripts/run-claude-review.sh` | Invokes Claude Code CLI with `Read/Grep/Glob` only, streams live progress, and writes report/status. |
| `.github/scripts/format-claude-stream.mjs` | Formats Claude `stream-json` into Actions log progress (tool calls, 10s heartbeats, final result). |
| `.github/scripts/publish-claude-review.sh` | Creates or updates the sticky `<!-- dispatch-claude-review -->` PR comment. |
| `.github/scripts/closeout-issues.sh` | Shared idempotent issue comment/close/label cleanup. |
| `.pi/skills/fanout/scripts/ticket-control.sh` | Local multi-round implement/review/fix controller; notifies main for every terminal state. |
| `.pi/skills/fanout/scripts/pr-watch.sh` | Per-PR watcher in the ticket control pane; reports check failures, review issues, local unpushed commits, and merge/close. |
| `.pi/skills/fanout/scripts/pr-closeout.sh` | Main-session local + GitHub closeout after merge. |
| `.pi/skills/fanout/scripts/render-pr-fix.sh` | Renders `prompts/pr-fix.md` for relaying GitHub failures to the implementation pane. |

## Required GitHub configuration

Repository settings (applied with admin API access):

- Actions enabled.
- `allow_auto_merge: true`.
- `delete_branch_on_merge: true`.

The `main` ruleset should require these status checks from GitHub Actions (`integration_id: 15368`):

- `verify`
- `claude-review`

Existing PR rules (0 required approvals, unresolved review threads block merge, squash-only merges) stay in place.

### Secret and optional variables

Add manually in **Settings → Secrets and variables → Actions** (or with `gh`):

```sh
gh secret set ANTHROPIC_API_KEY --repo whosydd/sparkdot
```

Optional overrides (repository variables, or secrets with the same names as fallbacks; this repo stores them as Secrets):

```sh
gh secret set ANTHROPIC_BASE_URL --repo whosydd/sparkdot --body 'https://opencode.ai/zen/go'
gh secret set CLAUDE_REVIEW_MODEL --repo whosydd/sparkdot --body 'muse-ember-1.1'
gh secret set CLAUDE_REVIEW_EFFORT --repo whosydd/sparkdot --body 'max'   # 默认 max；值：low/medium/high/xhigh/max
```

If `ANTHROPIC_BASE_URL` is unset, Claude Code uses the default Anthropic endpoint. If `CLAUDE_REVIEW_MODEL` is set, it is mapped to the Claude Code model aliases used by the CLI. `CLAUDE_REVIEW_EFFORT` defaults to `max` when both the variable and secret are absent; set `CLAUDE_REVIEW_EFFORT` as a secret with `max` to keep all overrides in Secrets.

Security behavior:

- `claude-review` runs only for PRs whose head repo is this repository and that are not drafts; fork PRs skip the job and never receive the secret.
- The Claude step has no `GH_TOKEN` and only `Read/Grep/Glob` tools; the PR comment is published by a separate step without the model secret.
- If `ANTHROPIC_API_KEY` is missing, the job fails and posts a comment explaining the missing secret, so auto-merge cannot bypass review.

## Progress visibility and non-blocking main session

- The `Run Claude final gate review` step uses `claude --output-format stream-json --include-partial-messages --verbose` piped through `.github/scripts/format-claude-stream.mjs`. Actions step logs show initialization, tool calls, 10-second heartbeats with elapsed time/generated characters/phase, and the final output; `claude-stream.jsonl` is also saved in the job temp dir for troubleshooting. Open the pending `claude-review` check link from the PR to watch live progress.
- The main Pi session must never block polling GitHub: no `sleep` loops, `gh run watch`, or `gh pr checks --watch`. It opens/enables auto-merge, starts `pr-watch.sh`, reports, and ends its turn. Watcher `[pr]` messages arrive through `rex send` when action is needed or the PR merges.
- If a run exceeds the 900-second step timeout, the workflow fails with an explicit timeout report comment; rerun the failed job from the Actions page after fixing configuration.

## Local watcher and closeout commands

Main session starts the watcher inside the ticket's existing control pane after opening the PR:

```sh
rex send --submit -b "$control_block" \
  "bash '$skill_dir/scripts/pr-watch.sh' --ticket '$n' --repo '$repo' --pr '$pr_number' --branch '$branch' --worktree '$worktree' --state-dir '$state_dir' --notify-block '$main_block'"
```

Watcher output lives in `$state_dir/pr-events.log`; the latest Claude review comment is saved to `$state_dir/pr-watch/last-claude-review.md`.

On a `[pr] ... 已合并` message, run:

```sh
bash "$skill_dir/scripts/pr-closeout.sh" --repo "$repo" --pr "$pr_number" --state-dir "$state_dir"
```

It writes `$state_dir/closeout.txt` and exits non-zero if any blocker remains (dirty worktree, cannot sync `main`, failed issue closeout, or tab close failure). Dirty worktrees and tabs are preserved rather than force-cleaned.
