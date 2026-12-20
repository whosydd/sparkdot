#!/bin/bash
# Generated per round by ticket-control.sh (macOS bash 3.2 compatible).
# Runs the two Pi headless review axes in parallel.

set -u

STATE_DIR='{{STATE_DIR}}'
WORKTREE='{{WORKTREE}}'
TICKET='{{TICKET}}'
ROUND='{{ROUND}}'
REVIEW_TIMEOUT='{{REVIEW_TIMEOUT}}'
STANDARDS_MODEL='{{STANDARDS_MODEL}}'
SPEC_MODEL='{{SPEC_MODEL}}'
STANDARDS_THINKING='{{STANDARDS_THINKING}}'
SPEC_THINKING='{{SPEC_THINKING}}'

STANDARDS_PROMPT="${STATE_DIR}/review-r${ROUND}.standards.prompt"
SPEC_PROMPT="${STATE_DIR}/review-r${ROUND}.spec.prompt"
STANDARDS_REPORT="${STATE_DIR}/review-r${ROUND}.standards.md"
SPEC_REPORT="${STATE_DIR}/review-r${ROUND}.spec.md"
STANDARDS_LOG="${STATE_DIR}/review-r${ROUND}.standards.headless.log"
SPEC_LOG="${STATE_DIR}/review-r${ROUND}.spec.headless.log"
DONE_FILE="${STATE_DIR}/review-r${ROUND}.headless.done"
ERROR_FILE="${STATE_DIR}/review-r${ROUND}.headless.error"

log() {
  printf '%s %s\n' "$(date '+%H:%M:%S')" "$*"
}

write_error() {
  printf '%s\n' "$*" > "$ERROR_FILE"
  log "ERROR: $*"
}

rm -f "$DONE_FILE" "$ERROR_FILE"
case "$REVIEW_TIMEOUT" in
  ''|*[!0-9]*) REVIEW_TIMEOUT=2700 ;;
esac

if ! cd "$WORKTREE"; then
  write_error "cannot cd to worktree: $WORKTREE"
  exit 1
fi
for prompt_file in "$STANDARDS_PROMPT" "$SPEC_PROMPT"; do
  if [ ! -f "$prompt_file" ]; then
    write_error "missing review prompt: $prompt_file"
    exit 1
  fi
done

log "headless review started: ticket=${TICKET} round=${ROUND} standards=${STANDARDS_MODEL}/${STANDARDS_THINKING} spec=${SPEC_MODEL}/${SPEC_THINKING}"
log "logs: ${STANDARDS_LOG} | ${SPEC_LOG}"

env -u REX_BLOCK -u REX_SESSION \
  pi -p --approve --no-session --no-extensions --no-mcp --exclude-tools edit \
  --model "$STANDARDS_MODEL" --thinking "$STANDARDS_THINKING" \
  "$(cat "$STANDARDS_PROMPT")" > "$STANDARDS_LOG" 2>&1 < /dev/null &
pid_std=$!

env -u REX_BLOCK -u REX_SESSION \
  pi -p --approve --no-session --no-extensions --no-mcp --exclude-tools edit \
  --model "$SPEC_MODEL" --thinking "$SPEC_THINKING" \
  "$(cat "$SPEC_PROMPT")" > "$SPEC_LOG" 2>&1 < /dev/null &
pid_spec=$!

deadline=$(( $(date +%s) + REVIEW_TIMEOUT ))
while :; do
  std_running=0
  spec_running=0
  kill -0 "$pid_std" 2>/dev/null && std_running=1
  kill -0 "$pid_spec" 2>/dev/null && spec_running=1
  if [ "$std_running" -eq 0 ] && [ "$spec_running" -eq 0 ]; then
    break
  fi
  now=$(date +%s)
  if [ "$now" -ge "$deadline" ]; then
    log "headless review timed out after ${REVIEW_TIMEOUT}s; terminating children"
    if command -v pkill >/dev/null 2>&1; then
      pkill -TERM -P "$pid_std" 2>/dev/null || true
      pkill -TERM -P "$pid_spec" 2>/dev/null || true
    fi
    kill -TERM "$pid_std" "$pid_spec" 2>/dev/null || true
    sleep 2
    kill -KILL "$pid_std" "$pid_spec" 2>/dev/null || true
    wait "$pid_std" 2>/dev/null || true
    wait "$pid_spec" 2>/dev/null || true
    write_error "timeout after ${REVIEW_TIMEOUT}s; logs: $STANDARDS_LOG | $SPEC_LOG"
    exit 1
  fi
  sleep 2
done

wait "$pid_std"; rc_std=$?
wait "$pid_spec"; rc_spec=$?

if [ "$rc_std" -ne 0 ] || [ "$rc_spec" -ne 0 ]; then
  write_error "headless pi failed (standards=$rc_std, spec=$rc_spec); logs: $STANDARDS_LOG | $SPEC_LOG"
  exit 1
fi

for report in "$STANDARDS_REPORT" "$SPEC_REPORT"; do
  if [ ! -s "$report" ]; then
    write_error "missing or empty report: $report; logs: $STANDARDS_LOG | $SPEC_LOG"
    exit 1
  fi
  if ! tr -d '\r' < "$report" | grep -Eq 'FINDINGS:[[:space:]]*[0-9]+'; then
    write_error "report missing FINDINGS line: $report; logs: $STANDARDS_LOG | $SPEC_LOG"
    exit 1
  fi
done

: > "$DONE_FILE"
log "headless review finished: reports=${STANDARDS_REPORT},${SPEC_REPORT}"
