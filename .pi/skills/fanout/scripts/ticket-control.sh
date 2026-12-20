#!/bin/bash
# Per-ticket controller for the pi-fanout extension.
# Runs inside the ticket's bottom control pane (macOS bash 3.2 compatible).
#
# Responsibilities:
#   1. Wait for the first implementation commit on the ticket branch.
#   2. For each round: pi engine runs two headless pi processes directly
#      from the controller; Claude Code uses one review pane.
#   3. Wait for the report file, parse its final FINDINGS line.
#   4. Relay findings to the implementation pane for fixes, then re-review.
#   5. Write final.txt + done marker and print the final conclusion.

set -u

usage() {
  cat <<'EOF'
Usage: ticket-control.sh --ticket N --worktree PATH --branch BRANCH \
  --impl-block BLOCK --impl-port PORT --review-port PORT --state-dir DIR \
  [--notify-block BLOCK] [-r N | --max-rounds N] \
  [--review-engine pi|claude] [--standards-model MODEL] [--spec-model MODEL] \
  [--standards-thinking LEVEL] [--spec-thinking LEVEL] \
  [--review-timeout SEC] [--fix-timeout SEC] [--first-commit-timeout SEC]
EOF
}

TICKET=""
WORKTREE=""
BRANCH=""
IMPL_BLOCK=""
IMPL_PORT=""
REVIEW_PORT=""
STATE_DIR=""
NOTIFY_BLOCK=""
MAX_ROUNDS=3
FIRST_COMMIT_TIMEOUT=${FIRST_COMMIT_TIMEOUT:-5400}
REVIEW_TIMEOUT=${REVIEW_TIMEOUT:-2700}
REVIEW_PROGRESS_INTERVAL=${REVIEW_PROGRESS_INTERVAL:-30}
FIX_TIMEOUT=${FIX_TIMEOUT:-3600}
COMMIT_POLL=${COMMIT_POLL:-15}
REPORT_POLL=${REPORT_POLL:-5}
FIX_POLL=${FIX_POLL:-5}
REVIEW_BLOCK=""
SPLIT_BLOCK=""
FINAL_TEST_LOG=""
REVIEW_ENGINE=${REVIEW_ENGINE:-pi}
STANDARDS_MODEL=${STANDARDS_MODEL:-opencode-go/muse-ember-1.1}
SPEC_MODEL=${SPEC_MODEL:-opencode-go/muse-ember-1.1}
STANDARDS_THINKING=${STANDARDS_THINKING:-max}
SPEC_THINKING=${SPEC_THINKING:-max}

while [ $# -gt 0 ]; do
  case "$1" in
    --ticket)
      [ $# -ge 2 ] || { printf 'missing value for --ticket\n' >&2; exit 2; }
      TICKET="$2"; shift 2 ;;
    --worktree)
      [ $# -ge 2 ] || { printf 'missing value for --worktree\n' >&2; exit 2; }
      WORKTREE="$2"; shift 2 ;;
    --branch)
      [ $# -ge 2 ] || { printf 'missing value for --branch\n' >&2; exit 2; }
      BRANCH="$2"; shift 2 ;;
    --impl-block)
      [ $# -ge 2 ] || { printf 'missing value for --impl-block\n' >&2; exit 2; }
      IMPL_BLOCK="$2"; shift 2 ;;
    --impl-port)
      [ $# -ge 2 ] || { printf 'missing value for --impl-port\n' >&2; exit 2; }
      IMPL_PORT="$2"; shift 2 ;;
    --review-port)
      [ $# -ge 2 ] || { printf 'missing value for --review-port\n' >&2; exit 2; }
      REVIEW_PORT="$2"; shift 2 ;;
    --state-dir)
      [ $# -ge 2 ] || { printf 'missing value for --state-dir\n' >&2; exit 2; }
      STATE_DIR="$2"; shift 2 ;;
    --notify-block)
      [ $# -ge 2 ] || { printf 'missing value for --notify-block\n' >&2; exit 2; }
      NOTIFY_BLOCK="$2"; shift 2 ;;
    --review-engine)
      [ $# -ge 2 ] || { printf 'missing value for --review-engine\n' >&2; exit 2; }
      REVIEW_ENGINE="$2"; shift 2 ;;
    --standards-model)
      [ $# -ge 2 ] || { printf 'missing value for --standards-model\n' >&2; exit 2; }
      STANDARDS_MODEL="$2"; shift 2 ;;
    --spec-model)
      [ $# -ge 2 ] || { printf 'missing value for --spec-model\n' >&2; exit 2; }
      SPEC_MODEL="$2"; shift 2 ;;
    --standards-thinking)
      [ $# -ge 2 ] || { printf 'missing value for --standards-thinking\n' >&2; exit 2; }
      STANDARDS_THINKING="$2"; shift 2 ;;
    --spec-thinking)
      [ $# -ge 2 ] || { printf 'missing value for --spec-thinking\n' >&2; exit 2; }
      SPEC_THINKING="$2"; shift 2 ;;
    -r|--max-rounds)
      [ $# -ge 2 ] || { printf 'missing value for %s\n' "$1" >&2; exit 2; }
      MAX_ROUNDS="$2"; shift 2 ;;
    --first-commit-timeout)
      [ $# -ge 2 ] || { printf 'missing value for --first-commit-timeout\n' >&2; exit 2; }
      FIRST_COMMIT_TIMEOUT="$2"; shift 2 ;;
    --review-timeout)
      [ $# -ge 2 ] || { printf 'missing value for --review-timeout\n' >&2; exit 2; }
      REVIEW_TIMEOUT="$2"; shift 2 ;;
    --fix-timeout)
      [ $# -ge 2 ] || { printf 'missing value for --fix-timeout\n' >&2; exit 2; }
      FIX_TIMEOUT="$2"; shift 2 ;;
    -h|--help)
      usage
      exit 0 ;;
    *)
      printf 'unknown argument: %s\n' "$1" >&2
      usage >&2
      exit 2 ;;
  esac
done

if [ -z "$TICKET" ] || [ -z "$WORKTREE" ] || [ -z "$BRANCH" ] || [ -z "$IMPL_BLOCK" ] || [ -z "$IMPL_PORT" ] || [ -z "$REVIEW_PORT" ] || [ -z "$STATE_DIR" ]; then
  printf 'missing required arguments\n' >&2
  usage >&2
  exit 2
fi

case "$REVIEW_PROGRESS_INTERVAL" in
  ''|*[!0-9]*|0) REVIEW_PROGRESS_INTERVAL=30 ;;
esac

case "$MAX_ROUNDS" in
  ''|*[!0-9]*)
    printf 'invalid max rounds: %s\n' "$MAX_ROUNDS" >&2
    exit 2 ;;
esac
if [ "$MAX_ROUNDS" -le 3 ]; then
  MAX_ROUNDS=3
fi
if [ "$MAX_ROUNDS" -gt 20 ]; then
  printf 'warning: review rounds %s exceed 20\n' "$MAX_ROUNDS" >&2
fi

case "$REVIEW_ENGINE" in
  pi|claude) ;;
  *)
    printf 'invalid --review-engine value: %s (expected pi or claude)\n' "$REVIEW_ENGINE" >&2
    exit 2 ;;
esac

for cmd in rex jq git; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    printf 'required command not found: %s\n' "$cmd" >&2
    exit 2
  fi
done
if [ "$REVIEW_ENGINE" = "claude" ]; then
  if ! command -v claude >/dev/null 2>&1; then
    printf 'required command not found: claude\n' >&2
    exit 2
  fi
else
  if ! command -v pi >/dev/null 2>&1; then
    printf 'required command not found: pi\n' >&2
    exit 2
  fi
fi

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
SKILL_DIR=$(cd "$SCRIPT_DIR/.." && pwd)
PROMPTS_DIR="${SKILL_DIR}/prompts"

STATE_DIR="${STATE_DIR%/}"
mkdir -p "$STATE_DIR"
FINAL_FILE="${STATE_DIR}/final.txt"
DONE_FILE="${STATE_DIR}/done"
LOG_FILE="${STATE_DIR}/control.log"
rm -f "$FINAL_FILE" "$DONE_FILE"

log() {
  local ts
  ts=$(date '+%H:%M:%S')
  printf '%s %s\n' "$ts" "$*"
  printf '%s %s\n' "$ts" "$*" >> "$LOG_FILE"
}

wait_first_commit() {
  local started
  started=$(date +%s)
  local last_log="$started"
  while :; do
    local count
    count=$(git -C "$WORKTREE" rev-list --count main..HEAD 2>/dev/null || printf '0')
    case "$count" in ''|*[!0-9]*) count=0 ;; esac
    if [ "$count" -gt 0 ]; then
      log "检测到实现分支已有 ${count} 个提交，开始评审流程。"
      return 0
    fi
    local now
    now=$(date +%s)
    if [ $(( now - started )) -ge "$FIRST_COMMIT_TIMEOUT" ]; then
      log "等待首个实现提交超时（${FIRST_COMMIT_TIMEOUT}s），未触发评审。"
      return 1
    fi
    if [ $(( now - last_log )) -ge 300 ]; then
      log "等待实现提交中（已等待 $(( (now - started) / 60 )) 分钟）...（分支：${BRANCH}）"
      last_log="$now"
    fi
    sleep "$COMMIT_POLL"
  done
}

render_review_prompt() {
  local round="$1"
  local report="${STATE_DIR}/review-r${round}.md"
  rm -f "$report"
  if [ "$REVIEW_ENGINE" = "pi" ]; then
    local axis template out axis_report
    for axis in standards spec; do
      axis_report="${STATE_DIR}/review-r${round}.${axis}.md"
      out="${STATE_DIR}/review-r${round}.${axis}.prompt"
      rm -f "$axis_report" "$out"
      template="${PROMPTS_DIR}/review-${axis}.md"
      if [ ! -f "$template" ]; then
        log "找不到评审 prompt 模板：${template}"
        return 1
      fi
      sed \
        -e "s|{{TICKET}}|${TICKET}|g" \
        -e "s|{{WORKTREE}}|${WORKTREE}|g" \
        -e "s|{{BRANCH}}|${BRANCH}|g" \
        -e "s|{{REPORT_PATH}}|${axis_report}|g" \
        -e "s|{{REVIEW_PORT}}|${REVIEW_PORT}|g" \
        "$template" > "$out"
      if [ "$round" -gt 1 ]; then
        local prev_round=$(( round - 1 ))
        local prev_axis="${STATE_DIR}/review-r${prev_round}.${axis}.md"
        printf '\n## 复查要求（第 %s 轮）\n\n上一轮本轴报告：`%s`\n\n先读取上一轮本轴报告，逐条确认上一轮每条发现是否已修复，并给出证据（文件/hunk/commit/diff）；未修复的继续列出。然后对当前 `git diff main...HEAD` 完整重做本轴评审。`FINDINGS:` 统计本轴当前仍未解决的问题总数（含上一轮未解决项）。\n' "$round" "$prev_axis" >> "$out"
      fi
    done

    local runner="${STATE_DIR}/run-review-r${round}.sh"
    local runner_log="${STATE_DIR}/review-r${round}.runner.log"
    local runner_pid="${STATE_DIR}/review-r${round}.runner.pid"
    local headless_done="${STATE_DIR}/review-r${round}.headless.done"
    local headless_error="${STATE_DIR}/review-r${round}.headless.error"
    local runner_tpl="${PROMPTS_DIR}/review-headless.sh"
    if [ ! -f "$runner_tpl" ]; then
      log "找不到评审模板：${runner_tpl}"
      return 1
    fi
    rm -f "$runner" "$runner_log" "$runner_pid" "$headless_done" "$headless_error" \
      "${STATE_DIR}/review-r${round}.standards.headless.log" \
      "${STATE_DIR}/review-r${round}.spec.headless.log"
    local headless_timeout="$REVIEW_TIMEOUT"
    case "$headless_timeout" in
      ''|*[!0-9]*) headless_timeout=2700 ;;
    esac
    if [ "$headless_timeout" -gt 30 ]; then
      headless_timeout=$(( headless_timeout - 15 ))
    fi
    sed \
      -e "s|{{STATE_DIR}}|${STATE_DIR}|g" \
      -e "s|{{WORKTREE}}|${WORKTREE}|g" \
      -e "s|{{TICKET}}|${TICKET}|g" \
      -e "s|{{ROUND}}|${round}|g" \
      -e "s|{{REVIEW_TIMEOUT}}|${headless_timeout}|g" \
      -e "s|{{STANDARDS_MODEL}}|${STANDARDS_MODEL}|g" \
      -e "s|{{SPEC_MODEL}}|${SPEC_MODEL}|g" \
      -e "s|{{STANDARDS_THINKING}}|${STANDARDS_THINKING}|g" \
      -e "s|{{SPEC_THINKING}}|${SPEC_THINKING}|g" \
      "$runner_tpl" > "$runner"
    chmod +x "$runner" 2>/dev/null || true
    return 0
  fi
  local prompt="${STATE_DIR}/review-r${round}.prompt"
  rm -f "$prompt"
  local template="${PROMPTS_DIR}/review-claude.md"
  if [ ! -f "$template" ]; then
    log "找不到评审 prompt 模板：${template}"
    return 1
  fi
  sed \
    -e "s|{{TICKET}}|${TICKET}|g" \
    -e "s|{{WORKTREE}}|${WORKTREE}|g" \
    -e "s|{{BRANCH}}|${BRANCH}|g" \
    -e "s|{{REPORT_PATH}}|${report}|g" \
    -e "s|{{REVIEW_PORT}}|${REVIEW_PORT}|g" \
    "$template" > "$prompt"
  if [ "$round" -gt 1 ]; then
    local prev_round=$(( round - 1 ))
    local prev_report="${STATE_DIR}/review-r${prev_round}.md"
    printf '\n## 复查要求（第 %s 轮）\n\n上一轮报告：`%s`\n\n先读取上一轮报告，逐条确认上一轮每条发现是否已修复，并给出证据（文件/hunk/commit/diff）；未修复的继续列出。然后对当前 `git diff main...HEAD` 做完整的两轴评审。`FINDINGS:` 统计当前仍未解决的问题总数（含上一轮未解决项）。\n' "$round" "$prev_report" >> "$prompt"
  fi
  return 0
}

close_review_panes() {
  if [ -n "$REVIEW_BLOCK" ]; then
    rex block close "$REVIEW_BLOCK" >/dev/null 2>&1 || true
    log "已关闭上一轮评审 pane（${REVIEW_BLOCK}）。"
    REVIEW_BLOCK=""
  fi
}

split_review_pane() { # $1 anchor block, $2 direction, $3 ratio, $4 label, $5 sh_cmd; sets SPLIT_BLOCK
  local created
  if ! created=$(rex split -b "$1" --split="$2" --ratio="$3" --label "$4" --keep-open --focus=false -c "$WORKTREE" --json -- sh -c "$5" 2>&1); then
    log "启动评审 pane 失败（label=${4}）：${created}"
    return 1
  fi
  SPLIT_BLOCK=$(printf '%s' "$created" | jq -er '.block_ids[0]' 2>/dev/null) || {
    log "无法解析评审 pane ID：${created}"
    return 1
  }
  return 0
}

start_review() {
  local round="$1"
  if [ "$REVIEW_ENGINE" = "claude" ]; then
    close_review_panes
    local prompt="${STATE_DIR}/review-r${round}.prompt"
    local label="review-${TICKET}-r${round}"
    local sh_cmd="exec claude --dangerously-skip-permissions \"\$(cat '${prompt}')\""
    split_review_pane "$IMPL_BLOCK" right 45 "$label" "$sh_cmd" || return 1
    REVIEW_BLOCK="$SPLIT_BLOCK"
    log "已启动第 ${round} 轮评审 pane（${REVIEW_BLOCK}，label ${label}）。"
    return 0
  fi
  local runner="${STATE_DIR}/run-review-r${round}.sh"
  local runner_log="${STATE_DIR}/review-r${round}.runner.log"
  local runner_pid_file="${STATE_DIR}/review-r${round}.runner.pid"
  if [ ! -f "$runner" ]; then
    log "找不到无头评审运行器：${runner}"
    return 1
  fi
  nohup bash "$runner" > "$runner_log" 2>&1 < /dev/null &
  local runner_pid=$!
  printf '%s\n' "$runner_pid" > "$runner_pid_file" 2>/dev/null || true
  log "已由控制器直接启动第 ${round} 轮 Pi 无头双轴评审（pid=${runner_pid}；日志：${STATE_DIR}/review-r${round}.{standards,spec}.headless.log）。"
  return 0
}

file_size() {
  local size
  size=$(wc -c < "$1" 2>/dev/null | tr -d ' ')
  case "$size" in ''|*[!0-9]*) size=0 ;; esac
  printf '%s' "$size"
}

wait_review_report() {
  local round="$1"
  local timeout="$2"
  local started
  started=$(date +%s)
  local last_log="$started"
  local now
  if [ "$REVIEW_ENGINE" = "pi" ]; then
    local headless_done="${STATE_DIR}/review-r${round}.headless.done"
    local headless_error="${STATE_DIR}/review-r${round}.headless.error"
    while :; do
      if [ -f "$headless_error" ]; then
        log "无头评审失败：$(cat "$headless_error" 2>/dev/null)"
        return 3
      fi
      if [ -f "$headless_done" ]; then
        return 0
      fi
      now=$(date +%s)
      if [ $(( now - started )) -ge "$timeout" ]; then
        return 2
      fi
      if [ $(( now - last_log )) -ge "$REVIEW_PROGRESS_INTERVAL" ]; then
        local elapsed=$(( now - started ))
        local elapsed_text="${elapsed}秒"
        if [ "$elapsed" -ge 60 ]; then
          elapsed_text="$(( elapsed / 60 ))分$(( elapsed % 60 ))秒"
        fi
        local standards_status="运行中"
        local spec_status="运行中"
        if [ -f "${STATE_DIR}/review-r${round}.standards.md" ]; then
          standards_status="报告已写出"
        fi
        if [ -f "${STATE_DIR}/review-r${round}.spec.md" ]; then
          spec_status="报告已写出"
        fi
        log "第 ${round}/${MAX_ROUNDS} 轮无头评审进行中（已等待 ${elapsed_text}；Standards=${standards_status}，Spec=${spec_status}）..."
        last_log="$now"
      fi
      sleep "$REPORT_POLL"
    done
  fi
  local report="${STATE_DIR}/review-r${round}.md"
  local last_size="-1"
  local stable=0
  while :; do
    if [ -f "$report" ]; then
      local size
      size=$(file_size "$report")
      if [ "$size" -gt 0 ] && [ "$size" = "$last_size" ]; then
        stable=$(( stable + 1 ))
      else
        stable=0
      fi
      last_size="$size"
      if [ "$size" -gt 0 ] && [ "$stable" -ge 2 ]; then
        return 0
      fi
    fi
    now=$(date +%s)
    if [ $(( now - started )) -ge "$timeout" ]; then
      return 2
    fi
    if [ $(( now - last_log )) -ge 300 ]; then
      log "等待评审报告 ${report} 中（已等待 $(( (now - started) / 60 )) 分钟）..."
      last_log="$now"
    fi
    sleep "$REPORT_POLL"
  done
}

compose_review_report() {
  local round="$1"
  local report="${STATE_DIR}/review-r${round}.md"
  local standard_report="${STATE_DIR}/review-r${round}.standards.md"
  local spec_report="${STATE_DIR}/review-r${round}.spec.md"
  local f_std f_spec
  f_std=$(parse_findings "$standard_report") || return 1
  f_spec=$(parse_findings "$spec_report") || return 1
  {
    printf '## Standards\n\n'
    tr -d '\r' < "$standard_report" | sed -E '/^[[:space:]]*FINDINGS:[[:space:]]*[0-9]+[[:space:]]*$/d'
    printf '\n## Spec\n\n'
    tr -d '\r' < "$spec_report" | sed -E '/^[[:space:]]*FINDINGS:[[:space:]]*[0-9]+[[:space:]]*$/d'
    printf '\nFINDINGS: %d\n' $(( f_std + f_spec ))
  } > "$report"
  return 0
}

parse_findings() {
  local report="$1"
  local line
  line=$(tr -d '\r' < "$report" 2>/dev/null | grep -E 'FINDINGS:[[:space:]]*[0-9]+' | tail -n 1)
  if [ -z "$line" ]; then
    printf ''
    return 1
  fi
  printf '%s' "$line" | sed -E 's/.*FINDINGS:[[:space:]]*([0-9]+).*/\1/'
  return 0
}

render_fix_prompt() {
  local round="$1"
  local report="${STATE_DIR}/review-r${round}.md"
  local out="${STATE_DIR}/fix-r${round}.md"
  local done_marker="${STATE_DIR}/fix-r${round}.done"
  rm -f "$done_marker" "$out"
  sed \
    -e "s|{{TICKET}}|${TICKET}|g" \
    -e "s|{{WORKTREE}}|${WORKTREE}|g" \
    -e "s|{{BRANCH}}|${BRANCH}|g" \
    -e "s|{{ROUND}}|${round}|g" \
    -e "s|{{REPORT_PATH}}|${report}|g" \
    -e "s|{{IMPL_PORT}}|${IMPL_PORT}|g" \
    -e "s|{{FIX_DONE_FILE}}|${done_marker}|g" \
    "${PROMPTS_DIR}/fix.md" > "$out"
  printf '%s' "$out"
}

send_fix() {
  local round="$1"
  local report="${STATE_DIR}/review-r${round}.md"
  local fix_prompt
  fix_prompt=$(render_fix_prompt "$round") || return 1
  local msg
  msg="评审发现需要修复。请立即读取并严格执行文件 ${fix_prompt} 中的修复指令（其中引用了本轮的评审报告 ${report}）。完成后执行文件要求的 touch 并逐条汇报。"
  if ! rex send --submit -b "$IMPL_BLOCK" "$msg" >/dev/null 2>&1; then
    log "向实现 pane 发送修复指令失败（${IMPL_BLOCK} 可能已退出）。"
    return 1
  fi
  log "已将第 ${round} 轮评审发现转给实现 pane。"
  return 0
}

wait_fix_done() {
  local round="$1"
  local old_head="$2"
  local timeout="$3"
  local done_marker="${STATE_DIR}/fix-r${round}.done"
  local started
  started=$(date +%s)
  local head_changed_at=""
  local last_log="$started"
  while :; do
    if [ -f "$done_marker" ]; then
      log "第 ${round} 轮修复完成（检测到完成标记）。"
      return 0
    fi
    local cur_head
    cur_head=$(git -C "$WORKTREE" rev-parse HEAD 2>/dev/null || printf '')
    if [ -n "$cur_head" ] && [ "$cur_head" != "$old_head" ]; then
      if [ -z "$head_changed_at" ]; then
        head_changed_at=$(date +%s)
        log "检测到修复提交 ${cur_head}，等待修复报告收尾..."
      fi
      local now_head
      now_head=$(date +%s)
      if [ $(( now_head - head_changed_at )) -ge 15 ]; then
        log "第 ${round} 轮修复完成（检测到分支新提交）。"
        return 0
      fi
    fi
    local now
    now=$(date +%s)
    if [ $(( now - started )) -ge "$timeout" ]; then
      log "等待第 ${round} 轮修复完成超时（${timeout}s）。"
      return 2
    fi
    if [ $(( now - last_log )) -ge 300 ]; then
      log "等待第 ${round} 轮修复完成（已等待 $(( (now - started) / 60 )) 分钟）..."
      last_log="$now"
    fi
    sleep "$FIX_POLL"
  done
}

run_final_test() {
  local config="$WORKTREE/playwright.local.config.ts"
  local log_file="${STATE_DIR}/final-test.log"
  FINAL_TEST_LOG="$log_file"
  : > "$log_file" 2>/dev/null || true
  if [ ! -f "$config" ]; then
    printf 'missing local Playwright config: %s\n' "$config" > "$log_file"
    log "提交 PR 前最终 Playwright 测试失败：缺少 ${config}。"
    return 1
  fi
  log "所有评审已通过（FINDINGS=0），开始提交 PR 前最终 Playwright 全量测试（只跑一次，日志：${log_file}）。"
  local rc=0
  ( cd "$WORKTREE" && npx playwright test --config playwright.local.config.ts ) > "$log_file" 2>&1 || rc=$?
  if [ "$rc" -ne 0 ]; then
    log "提交 PR 前最终 Playwright 测试失败（rc=${rc}），日志：${log_file}"
    tail -n 80 "$log_file" | while IFS= read -r line; do log "  ${line}"; done
    return 1
  fi
  log "提交 PR 前最终 Playwright 测试通过。"
  tail -n 20 "$log_file" | while IFS= read -r line; do log "  ${line}"; done
  return 0
}

write_final() {
  local status="$1"
  local rounds="$2"
  local findings="$3"
  local report="$4"
  {
    printf 'ticket=%s\n' "$TICKET"
    printf 'status=%s\n' "$status"
    printf 'rounds=%s\n' "$rounds"
    printf 'report=%s\n' "$report"
    if [ -n "${FINAL_TEST_LOG:-}" ]; then
      printf 'final_test_log=%s\n' "$FINAL_TEST_LOG"
    fi
    printf 'findings=%s\n' "$findings"
    printf 'branch=%s\n' "$BRANCH"
    printf 'worktree=%s\n' "$WORKTREE"
    printf 'state_dir=%s\n' "$STATE_DIR"
    printf 'impl_block=%s\n' "$IMPL_BLOCK"
    printf 'impl_port=%s\n' "$IMPL_PORT"
    printf 'review_port=%s\n' "$REVIEW_PORT"
    printf 'review_block=%s\n' "${REVIEW_BLOCK:-}"
    if [ -f "${STATE_DIR}/meta.env" ]; then
      while IFS='=' read -r meta_key meta_value || [ -n "$meta_key" ]; do
        case "$meta_key" in
          window_id|tab_label|control_block|main_block|main_window_id|repo)
            printf '%s=%s\n' "$meta_key" "$meta_value" ;;
        esac
      done < "${STATE_DIR}/meta.env"
    fi
  } > "$FINAL_FILE"
  : > "$DONE_FILE"
  log "================ ticket #${TICKET} 最终结论 ================"
  log "status=${status} rounds=${rounds} findings=${findings}"
  if [ -n "$report" ] && [ -f "$report" ]; then
    log "report=${report}"
    log "----- 报告前 60 行 -----"
    sed -n '1,60p' "$report"
    log "------------------------"
  fi
  log "============================================================"
  notify_main "$status" "$rounds" "$findings" "$report"
}

notify_main() {
  local status="$1"
  local rounds="$2"
  local findings="$3"
  local report="$4"
  if [ -z "${NOTIFY_BLOCK:-}" ]; then
    log "未配置 --notify-block，跳过向主会话报告。"
    return 0
  fi
  local report_text
  if [ -n "$report" ] && [ -f "$report" ]; then
    report_text="$report"
  else
    report_text="无"
  fi
  local msg
  if [ "$status" = "clean" ]; then
    msg="[fanout] ticket #${TICKET} 开发完成且评审通过（status=clean, rounds=${rounds}, findings=${findings}）。分支=${BRANCH}，worktree=${WORKTREE}，报告=${report_text}，状态文件=${FINAL_FILE}，meta=${STATE_DIR}/meta.env。请按 /fanout 流程验证并推送分支、创建 PR、开启 auto-merge，并在控制 pane 启动 PR watcher 后向用户汇报 PR；不要等待其他 ticket。"
  else
    msg="[fanout] ticket #${TICKET} 状态=${status}（rounds=${rounds}, findings=${findings}）。分支=${BRANCH}，worktree=${WORKTREE}，报告=${report_text}，状态文件=${FINAL_FILE}，meta=${STATE_DIR}/meta.env。请读取 final.txt 与报告并向用户报告问题；不要自行重开评审循环或清理 worktree。"
  fi
  if rex send --submit -b "$NOTIFY_BLOCK" "$msg" >/dev/null 2>&1; then
    log "已向主会话（${NOTIFY_BLOCK}）报告 ticket #${TICKET} 状态=${status}。"
  else
    log "向主会话（${NOTIFY_BLOCK}）发送报告失败。"
  fi
}

log "ticket #${TICKET} 控制器启动：worktree=${WORKTREE} branch=${BRANCH} impl_block=${IMPL_BLOCK} impl_port=${IMPL_PORT} review_port=${REVIEW_PORT} review_engine=${REVIEW_ENGINE} state_dir=${STATE_DIR}"

if ! wait_first_commit; then
  write_final "timeout-waiting-implementation" "0" "unknown" ""
  exit 0
fi

round=1
last_report=""
while [ "$round" -le "$MAX_ROUNDS" ]; do
  if ! render_review_prompt "$round"; then
    write_final "error-rendering-review-prompt" "$round" "unknown" "${last_report:-}"
    exit 1
  fi
  report="${STATE_DIR}/review-r${round}.md"
  log "--- 第 ${round}/${MAX_ROUNDS} 轮评审开始 ---"
  if ! start_review "$round"; then
    write_final "error-starting-review" "$round" "unknown" "${last_report:-}"
    exit 1
  fi
  wait_review_report "$round" "$REVIEW_TIMEOUT"
  wait_status=$?
  if [ "$wait_status" -ne 0 ]; then
    if [ "$wait_status" -eq 3 ]; then
      log "第 ${round} 轮无头评审失败：$(cat "${STATE_DIR}/review-r${round}.headless.error" 2>/dev/null)"
      write_final "error-headless-review" "$round" "unknown" "$report"
    else
      log "第 ${round} 轮评审报告超时或缺失：${report}"
      write_final "timeout-waiting-review" "$round" "unknown" "$report"
    fi
    exit 1
  fi
  if [ "$REVIEW_ENGINE" = "pi" ]; then
    if ! compose_review_report "$round"; then
      log "第 ${round} 轮评审报告缺少 FINDINGS 行：${STATE_DIR}/review-r${round}.standards.md 或 .spec.md"
      write_final "error-missing-findings" "$round" "unknown" "$report"
      exit 1
    fi
  fi
  findings=$(parse_findings "$report") || findings=""
  if [ -z "$findings" ]; then
    log "第 ${round} 轮评审报告缺少 FINDINGS 行：${report}"
    write_final "error-missing-findings" "$round" "unknown" "$report"
    exit 1
  fi
  last_report="$report"
  log "第 ${round} 轮评审完成：FINDINGS=${findings}，report=${report}"
  if [ "$findings" -eq 0 ]; then
    if ! run_final_test; then
      write_final "failed-final-test" "$round" "0" "$report"
      exit 1
    fi
    write_final "clean" "$round" "0" "$report"
    exit 0
  fi
  if [ "$round" -ge "$MAX_ROUNDS" ]; then
    log "已达到最大评审轮数 ${MAX_ROUNDS}，仍有 ${findings} 条发现，停止并交给人处理。"
    write_final "unresolved" "$round" "$findings" "$report"
    exit 0
  fi
  old_head=$(git -C "$WORKTREE" rev-parse HEAD 2>/dev/null || printf '')
  if ! send_fix "$round"; then
    write_final "error-sending-fix" "$round" "$findings" "$report"
    exit 1
  fi
  if ! wait_fix_done "$round" "$old_head" "$FIX_TIMEOUT"; then
    write_final "timeout-waiting-fix" "$round" "$findings" "$report"
    exit 1
  fi
  round=$(( round + 1 ))
done
