#!/bin/bash
# Per-ticket PR watcher for the dispatch workflow.
# Runs inside the ticket's control pane (macOS bash 3.2 compatible).
#
# Watches a GitHub PR for:
#   - failed required checks / Claude review gate
#   - merge conflicts, changes requested, missing auto-merge
#   - local commits that have not been pushed to the PR
#   - merge or closed-without-merge
# Reports meaningful new events to the main Pi session via `rex send`.
# Full event history is appended to ${STATE_DIR}/pr-events.log.

set -u

usage() {
  cat <<'EOF'
Usage: pr-watch.sh --ticket N --repo OWNER/REPO --pr N --branch BRANCH \
  --worktree PATH --state-dir DIR --notify-block BLOCK \
  [--impl-block BLOCK] [--poll SECONDS] [--once]
EOF
}

TICKET=""
REPO=""
PR=""
BRANCH=""
WORKTREE=""
STATE_DIR=""
NOTIFY_BLOCK=""
IMPL_BLOCK=""
POLL="${PR_WATCH_POLL:-20}"
ONCE=0

while [ $# -gt 0 ]; do
  case "$1" in
    --ticket)
      [ $# -ge 2 ] || { printf 'missing value for --ticket\n' >&2; exit 2; }
      TICKET="$2"; shift 2 ;;
    --repo)
      [ $# -ge 2 ] || { printf 'missing value for --repo\n' >&2; exit 2; }
      REPO="$2"; shift 2 ;;
    --pr)
      [ $# -ge 2 ] || { printf 'missing value for --pr\n' >&2; exit 2; }
      PR="$2"; shift 2 ;;
    --branch)
      [ $# -ge 2 ] || { printf 'missing value for --branch\n' >&2; exit 2; }
      BRANCH="$2"; shift 2 ;;
    --worktree)
      [ $# -ge 2 ] || { printf 'missing value for --worktree\n' >&2; exit 2; }
      WORKTREE="$2"; shift 2 ;;
    --state-dir)
      [ $# -ge 2 ] || { printf 'missing value for --state-dir\n' >&2; exit 2; }
      STATE_DIR="$2"; shift 2 ;;
    --notify-block)
      [ $# -ge 2 ] || { printf 'missing value for --notify-block\n' >&2; exit 2; }
      NOTIFY_BLOCK="$2"; shift 2 ;;
    --impl-block)
      [ $# -ge 2 ] || { printf 'missing value for --impl-block\n' >&2; exit 2; }
      IMPL_BLOCK="$2"; shift 2 ;;
    --poll)
      [ $# -ge 2 ] || { printf 'missing value for --poll\n' >&2; exit 2; }
      POLL="$2"; shift 2 ;;
    --once)
      ONCE=1; shift ;;
    -h|--help)
      usage; exit 0 ;;
    *)
      printf 'unknown argument: %s\n' "$1" >&2
      usage >&2
      exit 2 ;;
  esac
done

if [ -z "$TICKET" ] || [ -z "$REPO" ] || [ -z "$PR" ] || [ -z "$BRANCH" ] || [ -z "$STATE_DIR" ]; then
  printf 'missing required arguments\n' >&2
  usage >&2
  exit 2
fi

case "$POLL" in
  ''|*[!0-9]*)
    printf 'invalid --poll value: %s\n' "$POLL" >&2
    exit 2 ;;
esac

for cmd in gh jq git; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    printf 'required command not found: %s\n' "$cmd" >&2
    exit 2
  fi
done
if [ -n "$NOTIFY_BLOCK" ] && ! command -v rex >/dev/null 2>&1; then
  printf 'required command not found: rex\n' >&2
  exit 2
fi

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
STATE_DIR="${STATE_DIR%/}"
WATCH_DIR="${STATE_DIR}/pr-watch"
LOG_FILE="${STATE_DIR}/pr-events.log"
mkdir -p "$WATCH_DIR"

log() {
  local ts
  ts=$(date '+%Y-%m-%d %H:%M:%S')
  printf '%s %s\n' "$ts" "$*"
  printf '%s %s\n' "$ts" "$*" >> "$LOG_FILE"
}

mark_once() {
  local key safe marker
  key="$1"
  safe=$(printf '%s' "$key" | tr -c 'A-Za-z0-9._-' '_' | cut -c1-160)
  marker="${WATCH_DIR}/mark-${safe}"
  if [ -f "$marker" ]; then
    return 1
  fi
  : > "$marker"
  return 0
}

notify_main() {
  local msg
  msg="$1"
  log "准备通知主会话：$msg"
  if [ -z "$NOTIFY_BLOCK" ]; then
    log "未配置 --notify-block，跳过向主会话发送。"
    return 0
  fi
  if rex send --submit -b "$NOTIFY_BLOCK" "$msg" >/dev/null 2>&1; then
    log "已向主会话（${NOTIFY_BLOCK}）发送通知。"
  else
    log "向主会话（${NOTIFY_BLOCK}）发送通知失败。"
  fi
  return 0
}

log "PR watcher 启动：ticket=#${TICKET} repo=${REPO} pr=#${PR} branch=${BRANCH} worktree=${WORKTREE} poll=${POLL}s"

while :; do
  if ! json=$(gh pr view "$PR" --repo "$REPO" --json state,url,isDraft,mergedAt,mergeCommit,mergeable,mergeStateStatus,reviewDecision,autoMergeRequest,headRefOid,headRefName,statusCheckRollup,comments 2>/dev/null); then
    log "gh pr view #${PR} 失败，稍后重试。"
    if [ "$ONCE" -eq 1 ]; then
      exit 1
    fi
    sleep "$POLL"
    continue
  fi

  state=$(printf '%s' "$json" | jq -r '.state // ""')
  head_sha=$(printf '%s' "$json" | jq -r '.headRefOid // ""')
  pr_url=$(printf '%s' "$json" | jq -r '.url // ""')

  if [ "$state" = "MERGED" ]; then
    merge_sha=$(printf '%s' "$json" | jq -r '.mergeCommit.oid // empty')
    if mark_once "merged-${PR}"; then
      notify_main "[pr] ticket #${TICKET} PR #${PR} 已合并（merge=${merge_sha:-unknown}，${pr_url}）。请主会话运行 closeout：bash '${SCRIPT_DIR}/pr-closeout.sh' --repo '${REPO}' --pr '${PR}' --state-dir '${STATE_DIR}'；事件日志=${LOG_FILE}。"
    fi
    : > "${STATE_DIR}/pr-merged"
    log "PR #${PR} 已合并，watcher 退出。"
    exit 0
  fi

  if [ "$state" != "OPEN" ]; then
    if mark_once "closed-${PR}"; then
      notify_main "[pr] ticket #${TICKET} PR #${PR} 已关闭且未合并（state=${state}，${pr_url}）。请主会话向用户报告并等待决定；不自动清理 worktree/tab。事件日志=${LOG_FILE}。"
    fi
    log "PR #${PR} 状态=${state}，watcher 退出。"
    exit 0
  fi

  claude_comment=$(printf '%s' "$json" | jq -r '[.comments[]? | select((.body // "") | contains("<!-- dispatch-claude-review -->"))] | last | .body // empty' 2>/dev/null || printf '')
  if [ -n "$claude_comment" ]; then
    printf '%s\n' "$claude_comment" > "${WATCH_DIR}/last-claude-review.md"
  fi

  printf '%s' "$json" | jq -r '.statusCheckRollup[]? | [(.name // .context // "check"), (.conclusion // .state // ""), (.status // ""), (.detailsUrl // .targetUrl // .details_url // "")] | @tsv' > "${WATCH_DIR}/checks.tsv" 2>/dev/null || : > "${WATCH_DIR}/checks.tsv"

  new_failures=""
  while IFS=$'\t' read -r check_name conclusion check_status details; do
    [ -n "$check_name" ] || continue
    norm=$(printf '%s' "$conclusion" | tr '[:lower:]' '[:upper:]')
    case "$norm" in
      FAILURE|ERROR|TIMED_OUT|ACTION_REQUIRED|STARTUP_FAILURE|CANCELLED) ;;
      *) continue ;;
    esac
    if mark_once "fail-${head_sha}-${check_name}-${norm}"; then
      entry="${check_name}=${norm}"
      if [ -n "$details" ]; then
        entry="${entry} (${details})"
      fi
      new_failures="${new_failures}${entry}; "
    fi
  done < "${WATCH_DIR}/checks.tsv"

  if [ -n "$new_failures" ]; then
    review_hint=""
    if [ -f "${WATCH_DIR}/last-claude-review.md" ]; then
      review_hint="；Claude 报告=${WATCH_DIR}/last-claude-review.md"
    fi
    notify_main "[pr] ticket #${TICKET} PR #${PR} 检查失败：${new_failures}（head=${head_sha}，${pr_url}）。请主会话读取 PR 评论与日志，渲染 pr-fix.md 发回实现 pane 修复；事件日志=${LOG_FILE}${review_hint}。"
  fi

  mergeable=$(printf '%s' "$json" | jq -r '.mergeable // ""')
  merge_state=$(printf '%s' "$json" | jq -r '.mergeStateStatus // ""')
  if [ "$mergeable" = "CONFLICTING" ] || [ "$merge_state" = "DIRTY" ]; then
    if mark_once "conflict-${head_sha}"; then
      notify_main "[pr] ticket #${TICKET} PR #${PR} 与目标分支冲突（mergeable=${mergeable}, mergeState=${merge_state}, head=${head_sha}，${pr_url}）。请主会话把冲突修复指令发回实现 pane（fetch origin main 后 merge，不要 force-push）；事件日志=${LOG_FILE}。"
    fi
  fi

  review_decision=$(printf '%s' "$json" | jq -r '.reviewDecision // ""')
  if [ "$review_decision" = "CHANGES_REQUESTED" ]; then
    if mark_once "review-${head_sha}-CHANGES_REQUESTED"; then
      notify_main "[pr] ticket #${TICKET} PR #${PR} 处于 CHANGES_REQUESTED（head=${head_sha}，${pr_url}）。请主会话读取评审意见并决定是否发回实现 pane；事件日志=${LOG_FILE}。"
    fi
  fi

  auto_merge=$(printf '%s' "$json" | jq -r 'if .autoMergeRequest then "on" else "off" end')
  if [ "$auto_merge" = "off" ]; then
    if mark_once "noauto-${head_sha}"; then
      notify_main "[pr] ticket #${TICKET} PR #${PR} 未启用 auto-merge（head=${head_sha}）。请主会话运行 gh pr merge ${PR} --repo '${REPO}' --auto --squash；事件日志=${LOG_FILE}。"
    fi
  fi

  if [ -n "$WORKTREE" ] && [ -d "$WORKTREE" ]; then
    local_head=$(git -C "$WORKTREE" rev-parse HEAD 2>/dev/null || printf '')
    if [ -n "$local_head" ] && [ "$local_head" != "$head_sha" ]; then
      if mark_once "local-${local_head}"; then
        notify_main "[pr] ticket #${TICKET} PR #${PR} 本地分支有新提交 ${local_head}（PR head=${head_sha}，尚未推送）。请主会话验证后运行 git -C '${WORKTREE}' push origin '${BRANCH}' 更新 PR，并确认 auto-merge；事件日志=${LOG_FILE}。"
      fi
    fi
  fi

  if [ "$ONCE" -eq 1 ]; then
    exit 0
  fi
  sleep "$POLL"
done
