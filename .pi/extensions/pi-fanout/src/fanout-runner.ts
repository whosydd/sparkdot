import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

export interface UsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  cost: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    total: number;
  };
}

export function emptyUsage(): UsageTotals {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Fold one pi assistant-message usage object into a running total. */
export function addUsage(target: UsageTotals, usage: unknown): void {
  if (!usage || typeof usage !== "object") return;
  const record = usage as Record<string, unknown>;
  target.input += num(record.input);
  target.output += num(record.output);
  target.cacheRead += num(record.cacheRead);
  target.cacheWrite += num(record.cacheWrite);
  const cost = record.cost;
  if (typeof cost === "number") {
    target.cost.total += cost;
  } else if (cost && typeof cost === "object") {
    const parts = cost as Record<string, unknown>;
    const ci = num(parts.input);
    const co = num(parts.output);
    const cr = num(parts.cacheRead);
    const cw = num(parts.cacheWrite);
    target.cost.input += ci;
    target.cost.output += co;
    target.cost.cacheRead += cr;
    target.cost.cacheWrite += cw;
    target.cost.total += num(parts.total) || ci + co + cr + cw;
  }
  target.totalTokens = target.input + target.output + target.cacheRead + target.cacheWrite;
}

export function sumUsage(usages: UsageTotals[]): UsageTotals {
  const total = emptyUsage();
  for (const usage of usages) {
    total.input += usage.input;
    total.output += usage.output;
    total.cacheRead += usage.cacheRead;
    total.cacheWrite += usage.cacheWrite;
    total.cost.input += usage.cost.input;
    total.cost.output += usage.cost.output;
    total.cost.cacheRead += usage.cost.cacheRead;
    total.cost.cacheWrite += usage.cost.cacheWrite;
    total.cost.total += usage.cost.total;
  }
  total.totalTokens = total.input + total.output + total.cacheRead + total.cacheWrite;
  return total;
}

export interface ParsedPiRun {
  text: string;
  usage: UsageTotals;
  failure?: string;
  turns: number;
}

/**
 * Read a `pi -p --mode json` stream: last assistant message with text wins,
 * usage is summed over every assistant message, and only the final assistant
 * message decides whether the run failed (an earlier provider error that pi
 * retried away is not a failure).
 */
export function parsePiJsonStream(stdout: string): ParsedPiRun {
  const usage = emptyUsage();
  let text = "";
  let failure: string | undefined;
  let turns = 0;

  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let event: unknown;
    try {
      event = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!event || typeof event !== "object") continue;
    const record = event as Record<string, unknown>;
    if (record.type !== "message_end") continue;
    const message = record.message;
    if (!message || typeof message !== "object") continue;
    const assistant = message as Record<string, unknown>;
    if (assistant.role !== "assistant") continue;

    turns += 1;
    addUsage(usage, assistant.usage);

    const content = Array.isArray(assistant.content) ? assistant.content : [];
    const textParts: string[] = [];
    for (const block of content) {
      if (!block || typeof block !== "object") continue;
      const part = block as Record<string, unknown>;
      if (part.type === "text" && typeof part.text === "string") textParts.push(part.text);
    }
    const joined = textParts.join("");
    if (joined.trim().length > 0) text = joined;

    if (assistant.stopReason === "error") {
      failure =
        typeof assistant.errorMessage === "string" && assistant.errorMessage.trim().length > 0
          ? assistant.errorMessage
          : "provider error";
    } else if (assistant.stopReason === "aborted") {
      failure = "aborted";
    } else {
      failure = undefined;
    }
  }

  return { text, usage, failure, turns };
}

export interface FanoutTaskInput {
  name: string;
  prompt: string;
  model?: string;
  thinking?: string;
  tools?: string;
  cwd?: string;
}

export interface FanoutTaskResult {
  name: string;
  model?: string;
  status: "completed" | "failed";
  text: string;
  error?: string;
  usage: UsageTotals;
  turns: number;
  exitCode: number | null;
}

export const READONLY_SYSTEM_PROMPT =
  "你是独立的只读检查者：只允许 read/grep/find/ls 与只读 bash（如 git diff/log/show、跑测试）。禁止修改文件、禁止 git commit/push、不要调用任何 skill、不要再启动 pi 子进程。只输出最终报告正文。";

export const DEFAULT_CHILD_TOOLS = "read,grep,find,ls,bash";
export const MAX_TASKS = 8;

export function buildChildArgs(task: FanoutTaskInput): string[] {
  const args = ["-p", "--no-session", "--approve", "--mode", "json"];
  if (task.model && task.model.trim()) args.push("--model", task.model.trim());
  if (task.thinking && task.thinking.trim()) args.push("--thinking", task.thinking.trim());
  args.push("--tools", task.tools && task.tools.trim() ? task.tools.trim() : DEFAULT_CHILD_TOOLS);
  args.push("--append-system-prompt", READONLY_SYSTEM_PROMPT);
  args.push(task.prompt);
  return args;
}

export function findExecutable(name: string): string | undefined {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // keep looking
    }
  }
  return undefined;
}

export function resolvePiInvocation(): { command: string; prefixArgs: string[] } {
  const currentScript = process.argv[1];
  const isBunVirtualScript =
    currentScript !== undefined &&
    (currentScript.startsWith("/$bunfs/root/") || /^[A-Za-z]:[\\/]~BUN[\\/]root[\\/]/.test(currentScript));
  const runtimeName = path.basename(process.execPath)
    .toLowerCase()
    .replace(/\.exe$/, "");
  if (
    currentScript &&
    !isBunVirtualScript &&
    fs.existsSync(currentScript) &&
    (runtimeName === "node" || runtimeName === "bun")
  ) {
    return { command: process.execPath, prefixArgs: [currentScript] };
  }
  const piPath = findExecutable("pi");
  if (piPath) return { command: piPath, prefixArgs: [] };
  if (currentScript && !isBunVirtualScript && fs.existsSync(currentScript)) {
    return { command: process.execPath, prefixArgs: [currentScript] };
  }
  throw new Error("无法解析 Pi CLI（PATH 中找不到 pi）");
}

function tailLine(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return lines.length > 0 ? lines[lines.length - 1] : "";
}

export interface RunFanoutOptions {
  cwd: string;
  signal?: AbortSignal;
}

/** Spawn one fresh `pi -p` child for a task; never rejects — failures become task results. */
export function runFanoutTask(task: FanoutTaskInput, options: RunFanoutOptions): Promise<FanoutTaskResult> {
  return new Promise((resolve) => {
    let invocation: { command: string; prefixArgs: string[] };
    try {
      invocation = resolvePiInvocation();
    } catch (error) {
      resolve({
        name: task.name,
        model: task.model,
        status: "failed",
        text: "",
        error: error instanceof Error ? error.message : String(error),
        usage: emptyUsage(),
        turns: 0,
        exitCode: null,
      });
      return;
    }

    let stdout = "";
    let stderr = "";
    let settled = false;
    let child: ReturnType<typeof spawn>;

    const finish = (exitCode: number | null, spawnError?: Error) => {
      if (settled) return;
      settled = true;
      const parsed = parsePiJsonStream(stdout);
      let error: string | undefined;
      if (spawnError) {
        error = spawnError.name === "AbortError" ? "aborted" : spawnError.message || "spawn failed";
      } else if (parsed.failure) {
        error = parsed.failure;
      } else if (exitCode !== 0) {
        const stderrTail = tailLine(stderr);
        error = `pi exited with code ${exitCode ?? "null"}${stderrTail ? `: ${stderrTail}` : ""}`;
      }
      resolve({
        name: task.name,
        model: task.model,
        status: error ? "failed" : "completed",
        text: parsed.text,
        error,
        usage: parsed.usage,
        turns: parsed.turns,
        exitCode,
      });
    };

    try {
      child = spawn(invocation.command, [...invocation.prefixArgs, ...buildChildArgs(task)], {
        cwd: task.cwd ? path.resolve(options.cwd, task.cwd) : options.cwd,
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"],
        signal: options.signal,
      });
    } catch (error) {
      finish(null, error instanceof Error ? error : new Error(String(error)));
      return;
    }

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-8000);
    });
    child.on("error", (error) => finish(null, error));
    child.on("close", (code) => finish(code));
  });
}
