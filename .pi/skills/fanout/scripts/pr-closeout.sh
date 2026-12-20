#!/bin/bash
# Local closeout for a merged dispatch PR.
# Runs in the main session (macOS bash 3.2 compatible).
#
# 1. Runs the shared GitHub issue closeout (idempotent with the Actions workflow).
# 2. Closes the ticket's Rex window and removes its clean worktree.
# 3. Deletes the local merged branch and any remaining remote head branch.
# 4. Syncs main to origin/main and verifies the final state.

set -u

usage() {
  cat <<'EOF'
Usage: pr-closeout.sh --repo OWNER/REPO --pr N --state-dir DIR [--repo-root PATH]
EOF
}

REPO=""
PR=""
STATE_DIR=""
REPO_ROOT=""

while [ $# -gt 0 ]; do
  case "$1" in
    --repo)
      [ $# -ge 2 ] || { printf 'missing value for --repo\n' >&2; exit 2; }
      REPO="$2"; shift 2 ;;
    --pr)
      [ $# -ge 2 ] || { printf 'missing value for --pr\n' >&2; exit 2; }
      PR="$2"; shift 2 ;;
    --state-dir)
      [ $# -ge 2 ] || { printf 'missing value for --state-dir\n' >&2; exit 2; }
      STATE_DIR="$2"; shift 2 ;;
    --repo-root)
      [ $# -ge 2 ] || { printf 'missing value for --repo-root\n' >&2; exit 2; }
      REPO_ROOT="$2"; shift 2 ;;
    -h|--help)
      usage; exit 0 ;;
    *)
      printf 'unknown argument: %s\n' "$1" >&2
      usage >&2
      exit 2 ;;
  esac
done

if [ -z "$REPO" ] || [ -z "$PR" ] || [ -z "$STATE_DIR" ]; then
  printf 'missing required arguments\n' >&2
  usage >&2
  exit 2
fi

for cmd in gh git jq rex awk; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    printf 'required command not found: %s\n' "$cmd" >&2
    exit 2
  fi
done

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
if [ -z "$REPO_ROOT" ]; then
  REPO_ROOT=$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel 2>/dev/null || true)
  if [ -z "$REPO_ROOT" ]; then
    REPO_ROOT=$(cd "${SCRIPT_DIR}/../../../.." && pwd)
  fi
fi
STATE_DIR="${STATE_DIR%/}"
META="${STATE_DIR}/meta.env"

blockers=""
add_blocker() {
  if [ -z "$blockers" ]; then
    blockers="$1"
  else
    blockers="${blockers}; $1"
  fi
}

get_meta() {
  local key
  key="$1"
  if [ ! -f "$META" ]; then
    return 0
  fi
  awk -v key="$key" 'index($0, key "=") == 1 { value = substr($0, length(key) + 2) } END { if (value != "") print value }' "$META"
}

pr_json=$(gh pr view "$PR" --repo "$REPO" --json state,mergedAt,mergeCommit,headRefName,headRepository,baseRefName,url,closingIssuesReferences 2>/dev/null) || {
  printf '无法读取 PR #%s（%s），closeout 中止。\n' "$PR" "$REPO" >&2
  exit 2
}
pr_state=$(printf '%s' "$pr_json" | jq -r '.state // ""')
if [ "$pr_state" != "MERGED" ]; then
  printf 'PR #%s 尚未合并（state=%s），拒绝 closeout。\n' "$PR" "$pr_state" >&2
  exit 2
fi

merge_sha=$(printf '%s' "$pr_json" | jq -r '.mergeCommit.oid // empty')
pr_url=$(printf '%s' "$pr_json" | jq -r '.url // ""')
base_ref=$(printf '%s' "$pr_json" | jq -r '.baseRefName // "main"')
pr_head_branch=$(printf '%s' "$pr_json" | jq -r '.headRefName // ""')
head_repo=$(printf '%s' "$pr_json" | jq -r '.headRepository.nameWithOwner // ""')

TICKET=$(get_meta ticket)
BRANCH=$(get_meta branch)
WORKTREE=$(get_meta worktree)
WINDOW_ID=$(get_meta window_id)
MAIN_WINDOW_ID=$(get_meta main_window_id)
[ -n "$BRANCH" ] || BRANCH="$pr_head_branch"
TICKET="${TICKET:-?}"

log_line() {
  printf '%s\n' "$*"
}

log_line "closeout ticket=#${TICKET} pr=#${PR} repo=${REPO} merge=${merge_sha:-unknown} url=${pr_url}"

branch_matches_pr=1
if [ -n "$pr_head_branch" ] && [ -n "$BRANCH" ] && [ "$pr_head_branch" != "$BRANCH" ]; then
  branch_matches_pr=0
  add_blocker "branch-mismatch(meta=${BRANCH},pr=${pr_head_branch})"
fi

# 1. Shared GitHub issue closeout (comments, close, queue-label cleanup, verification).
if [ -f "${REPO_ROOT}/.github/scripts/closeout-issues.sh" ]; then
  if ! GH_REPO="$REPO" PR_NUMBER="$PR" bash "${REPO_ROOT}/.github/scripts/closeout-issues.sh"; then
    add_blocker "issue-closeout-failed"
  fi
else
  add_blocker "missing-closeout-issues-script"
fi

# 2. Local repo/main sync.
main_synced=no
if [ -n "$(git -C "$REPO_ROOT" status --porcelain --untracked-files=no 2>/dev/null)" ]; then
  add_blocker "main-worktree-tracked-dirty"
else
  if ! git -C "$REPO_ROOT" fetch --prune origin >/dev/null 2>&1; then
    add_blocker "git-fetch-failed"
  else
    current_branch=$(git -C "$REPO_ROOT" symbolic-ref --short HEAD 2>/dev/null || printf '')
    if [ "$current_branch" != "$base_ref" ]; then
      if ! git -C "$REPO_ROOT" switch "$base_ref" >/dev/null 2>&1; then
        add_blocker "main-switch-failed"
      fi
    fi
    if [ "$(git -C "$REPO_ROOT" symbolic-ref --short HEAD 2>/dev/null || printf '')" = "$base_ref" ]; then
      if git -C "$REPO_ROOT" merge --ff-only "origin/${base_ref}" >/dev/null 2>&1; then
        main_synced=yes
      else
        add_blocker "main-ff-merge-failed"
      fi
    fi
  fi
fi

# 3. Inspect the worktree; remove only known local-only helper configs.
worktree_exists=no
worktree_clean=0
if [ -n "$WORKTREE" ] && [ -d "$WORKTREE" ]; then
  worktree_exists=yes
  local_file="playwright.local.config.ts"
  if [ -f "${WORKTREE}/${local_file}" ] && ! git -C "$WORKTREE" ls-files --error-unmatch "$local_file" >/dev/null 2>&1; then
    rm -f "${WORKTREE}/${local_file}"
  fi
  local_file="playwright.review.config.ts"
  if [ -f "${WORKTREE}/${local_file}" ] && ! git -C "$WORKTREE" ls-files --error-unmatch "$local_file" >/dev/null 2>&1; then
    rm -f "${WORKTREE}/${local_file}"
  fi
  wt_status=$(git -C "$WORKTREE" status --porcelain 2>/dev/null || printf 'ERROR\n')
  if [ "$wt_status" = "ERROR" ]; then
    add_blocker "worktree-status-failed"
  elif [ -n "$wt_status" ]; then
    add_blocker "worktree-dirty"
  else
    worktree_clean=1
  fi
fi

# 4. Close the ticket's Rex window (never the main window).
tab_closed=no
if [ "$worktree_exists" = "no" ] || [ "$worktree_clean" -eq 1 ]; then
  if [ -z "$WINDOW_ID" ]; then
    tab_closed=unknown
  elif [ -n "$MAIN_WINDOW_ID" ] && [ "$WINDOW_ID" = "$MAIN_WINDOW_ID" ]; then
    add_blocker "window-id-equals-main"
  else
    if rex window inspect "$WINDOW_ID" >/dev/null 2>&1; then
      if rex window close "$WINDOW_ID" >/dev/null 2>&1; then
        tab_closed=yes
      else
        add_blocker "window-close-failed"
      fi
    else
      tab_closed=yes
    fi
  fi
else
  tab_closed=skipped-dirty
fi

# 5. Remove the worktree after the ticket window is closed.
worktree_removed=no
if [ "$worktree_exists" = "no" ]; then
  worktree_removed=yes
elif [ "$worktree_clean" -eq 1 ] && [ "$tab_closed" = "yes" -o "$tab_closed" = "unknown" ]; then
  if git -C "$REPO_ROOT" worktree remove "$WORKTREE" >/dev/null 2>&1; then
    worktree_removed=yes
  elif [ ! -d "$WORKTREE" ]; then
    worktree_removed=yes
  else
    add_blocker "worktree-remove-failed"
  fi
fi
git -C "$REPO_ROOT" worktree prune >/dev/null 2>&1 || true

# 6. Delete the local merged branch.
branch_deleted=no
if [ "$branch_matches_pr" -eq 1 ] && [ -n "$BRANCH" ]; then
  if [ "$worktree_removed" = "yes" ]; then
    if git -C "$REPO_ROOT" show-ref --verify --quiet "refs/heads/${BRANCH}"; then
      if git -C "$REPO_ROOT" branch -D "$BRANCH" >/dev/null 2>&1; then
        branch_deleted=yes
      else
        add_blocker "local-branch-delete-failed"
      fi
    else
      branch_deleted=yes
    fi
  else
    add_blocker "local-branch-kept-worktree-present"
  fi
fi

# 7. Delete any remote head branch left behind (delete_branch_on_merge usually handles it).
remote_branch_deleted=no
if [ "$branch_matches_pr" -eq 1 ] && [ -n "$BRANCH" ]; then
  if [ -n "$head_repo" ] && [ "$head_repo" != "$REPO" ]; then
    add_blocker "head-branch-in-fork(${head_repo})"
  else
    remote_heads=$(git -C "$REPO_ROOT" ls-remote --heads origin "$BRANCH" 2>/dev/null)
    remote_check_exit=$?
    if [ "$remote_check_exit" -ne 0 ]; then
      add_blocker "remote-branch-check-failed"
    elif [ -z "$remote_heads" ]; then
      remote_branch_deleted=yes
    elif git -C "$REPO_ROOT" push origin --delete "$BRANCH" >/dev/null 2>&1; then
      remote_branch_deleted=yes
    else
      add_blocker "remote-branch-delete-failed"
    fi
  fi
fi
git -C "$REPO_ROOT" fetch --prune origin >/dev/null 2>&1 || true

if [ -n "$blockers" ]; then
  final_status=blocked
else
  final_status=ok
fi

{
  printf 'status=%s\n' "$final_status"
  printf 'ticket=#%s\n' "$TICKET"
  printf 'pr=#%s\n' "$PR"
  printf 'url=%s\n' "$pr_url"
  printf 'merge_commit=%s\n' "${merge_sha:-unknown}"
  printf 'branch=%s\n' "$BRANCH"
  printf 'worktree_removed=%s\n' "$worktree_removed"
  printf 'branch_deleted=%s\n' "$branch_deleted"
  printf 'remote_branch_deleted=%s\n' "$remote_branch_deleted"
  printf 'tab_closed=%s\n' "$tab_closed"
  printf 'main_synced=%s\n' "$main_synced"
  printf 'blockers=%s\n' "${blockers:-none}"
} | tee "${STATE_DIR}/closeout.txt"

if [ "$final_status" != "ok" ]; then
  exit 1
fi
exit 0
