# PR closeout

Runs after a PR merges. Input: the PR number, plus any issue numbers the user names explicitly.

Use `gh` and `git` from the repo root. Never force-push, delete tags, or touch issues and branches outside this closeout.

## 1. Collect the scope

Read the PR with `gh pr view <n> --json number,title,isDraft,baseRefName,headRefName,headRepository,mergedAt,mergeable,reviewDecision,statusCheckRollup,body` and `gh pr view <n> --comments`.

Issues to close come from two sources: the closing keywords in the PR body and comments (`Closes`, `Fixes`, `Resolves`), and the issue numbers the user named. Deduplicate. A bare `Refs`, a parent issue, or a passing mention stays open.

Done when you hold a confirmed list of issues that must end closed.

## 2. Merge

Already merged (`mergedAt` set) → skip to step 3.

Merge only when the PR is not a draft, has no conflicts, `mergeable` is `MERGEABLE`, the review decision is approved or no review is required, and every required check passes:

```sh
gh pr merge <n> --squash
```

"no checks reported" is not a failure — a repo with no checks configured still merges. A failed or pending required check, a change request, or any other merge gate stops the merge: report the blockers and stop here.

Done when the PR state is `MERGED` and you know its merge commit.

## 3. Close the issues

For fanout-driven PRs, the `PR closeout` GitHub workflow runs `.github/scripts/closeout-issues.sh` automatically on merge; the local closeout script calls the same script idempotently to cover for workflow races or reruns. For manual closeout, post the pointer comment before closing and remove the queue labels afterwards:

```sh
gh issue comment <n> --body "Closed by #<pr>, which merged in <merge-commit>."
gh issue close <n>
```

Done when every issue in scope reads `CLOSED` and carries the comment.

## 4. Clear the queue labels

Remove the work-queue labels from the closed issues — `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human` (see [`triage-labels.md`](triage-labels.md)). `wontfix`, topic labels, milestones, and any other classification stay put.

Done when no closed scope issue carries a queue label.

## 5. Clean the branch

Check `git status` first and leave every uncommitted change and untracked file alone: no stash, no reset, no checkout that overwrites them. Then sync the base:

```sh
git fetch origin
git switch <base>
git merge --ff-only origin/<base>
```

Delete the head branch only when the PR is merged, the branch lives in this repo (not a fork owner's), and it is not the default branch. `git branch -d <head>` handles the normal case. `-D` is allowed only after re-confirming the PR is merged and the branch holds no uncommitted work of yours — squash merges never contain the original head commit, so Git calls a legitimately merged branch "unmerged". Delete the remote end only when `git ls-remote --heads origin <head>` finds it:

```sh
git push origin --delete <head>
git fetch --prune origin
```

If uncommitted work blocks a safe switch or delete, keep the branch and report why.

## 6. Verify

Re-check the PR's merge commit, each scope issue's state and remaining labels, the local and remote head branch, and the current branch plus working tree. Report what finished and what did not.

## 7. Dispatch worktree and Rex tab cleanup

When the merged PR came from the local `/skill:fanout` skill, the ticket's state directory `/tmp/fanout-<repo>-<ticket>/meta.env` records `branch`, `worktree`, `window_id`, `main_window_id`, and `state_dir`. Run the idempotent local closeout instead of deleting branches/tabs by hand:

```sh
bash .pi/skills/fanout/scripts/pr-closeout.sh --repo <owner/repo> --pr <n> --state-dir <state_dir>
```

It verifies the PR is merged, runs the shared issue closeout, syncs `main` when the main repository has no tracked changes, removes only the known local-only helper configs (`playwright.local.config.ts`, `playwright.review.config.ts`) before removing a clean worktree, refuses to touch dirty worktrees, closes the ticket's Rex window (never `main_window_id`), deletes the merged local branch with `-D` only after the worktree is gone, deletes a leftover remote head branch if present, and writes `closeout.txt` with `blockers=` when it could not finish. Report blockers instead of forcing cleanup.
