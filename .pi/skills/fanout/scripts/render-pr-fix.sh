#!/bin/bash
# Render prompts/pr-fix.md for a GitHub PR check/review failure.
# Writes the rendered prompt to stdout (macOS bash 3.2 compatible).

set -u

usage() {
  cat <<'EOF'
Usage: render-pr-fix.sh --ticket N --worktree PATH --branch BRANCH --pr N \
  --pr-url URL --repo OWNER/REPO --impl-port PORT --reason TEXT \
  --events-log PATH --review-report PATH --notify-block BLOCK
EOF
}

TICKET=""
WORKTREE=""
BRANCH=""
PR=""
PR_URL=""
REPO=""
IMPL_PORT=""
REASON=""
EVENTS_LOG=""
REVIEW_REPORT=""
NOTIFY_BLOCK=""

while [ $# -gt 0 ]; do
  case "$1" in
    --ticket) [ $# -ge 2 ] || { printf 'missing value for --ticket\n' >&2; exit 2; }; TICKET="$2"; shift 2 ;;
    --worktree) [ $# -ge 2 ] || { printf 'missing value for --worktree\n' >&2; exit 2; }; WORKTREE="$2"; shift 2 ;;
    --branch) [ $# -ge 2 ] || { printf 'missing value for --branch\n' >&2; exit 2; }; BRANCH="$2"; shift 2 ;;
    --pr) [ $# -ge 2 ] || { printf 'missing value for --pr\n' >&2; exit 2; }; PR="$2"; shift 2 ;;
    --pr-url) [ $# -ge 2 ] || { printf 'missing value for --pr-url\n' >&2; exit 2; }; PR_URL="$2"; shift 2 ;;
    --repo) [ $# -ge 2 ] || { printf 'missing value for --repo\n' >&2; exit 2; }; REPO="$2"; shift 2 ;;
    --impl-port) [ $# -ge 2 ] || { printf 'missing value for --impl-port\n' >&2; exit 2; }; IMPL_PORT="$2"; shift 2 ;;
    --reason) [ $# -ge 2 ] || { printf 'missing value for --reason\n' >&2; exit 2; }; REASON="$2"; shift 2 ;;
    --events-log) [ $# -ge 2 ] || { printf 'missing value for --events-log\n' >&2; exit 2; }; EVENTS_LOG="$2"; shift 2 ;;
    --review-report) [ $# -ge 2 ] || { printf 'missing value for --review-report\n' >&2; exit 2; }; REVIEW_REPORT="$2"; shift 2 ;;
    --notify-block) [ $# -ge 2 ] || { printf 'missing value for --notify-block\n' >&2; exit 2; }; NOTIFY_BLOCK="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) printf 'unknown argument: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

if [ -z "$TICKET" ] || [ -z "$WORKTREE" ] || [ -z "$BRANCH" ] || [ -z "$PR" ] || [ -z "$PR_URL" ] || [ -z "$REPO" ] || [ -z "$IMPL_PORT" ] || [ -z "$REASON" ] || [ -z "$NOTIFY_BLOCK" ]; then
  printf 'missing required arguments\n' >&2
  usage >&2
  exit 2
fi

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
TEMPLATE="${SCRIPT_DIR}/../prompts/pr-fix.md"

escape() {
  printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/&/\\&/g' -e 's/|/\\|/g'
}

sed \
  -e "s|{{TICKET}}|$(escape "$TICKET")|g" \
  -e "s|{{WORKTREE}}|$(escape "$WORKTREE")|g" \
  -e "s|{{BRANCH}}|$(escape "$BRANCH")|g" \
  -e "s|{{PR}}|$(escape "$PR")|g" \
  -e "s|{{PR_URL}}|$(escape "$PR_URL")|g" \
  -e "s|{{REPO}}|$(escape "$REPO")|g" \
  -e "s|{{IMPL_PORT}}|$(escape "$IMPL_PORT")|g" \
  -e "s|{{REASON}}|$(escape "$REASON")|g" \
  -e "s|{{EVENTS_LOG}}|$(escape "$EVENTS_LOG")|g" \
  -e "s|{{REVIEW_REPORT}}|$(escape "$REVIEW_REPORT")|g" \
  -e "s|{{NOTIFY_BLOCK}}|$(escape "$NOTIFY_BLOCK")|g" \
  "$TEMPLATE"
