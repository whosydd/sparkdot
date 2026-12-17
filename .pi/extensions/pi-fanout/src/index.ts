import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { loadFanoutConfig } from "./config.ts";
import {
  MAX_TASKS,
  emptyUsage,
  runFanoutTask,
  sumUsage,
  type FanoutTaskInput,
  type FanoutTaskResult,
} from "./fanout-runner.ts";
import { launchFanout } from "./launcher.ts";

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.dirname(SRC_DIR);
const HANDOFF_FILE = path.join(EXT_DIR, "HANDOFF.md");
const HANDOFF_MARKER = "<!-- fanout-handoff -->";

function tell(ctx: ExtensionContext, text: string, level: "info" | "warning" | "error" = "info"): void {
  if (ctx.hasUI) ctx.ui.notify(text, level);
  else process.stderr.write(`[pi-fanout] ${text}\n`);
}

function loadHandoff(): string | undefined {
  try {
    return fs.readFileSync(HANDOFF_FILE, "utf8").replaceAll("{{FANOUT_DIR}}", EXT_DIR);
  } catch {
    return undefined;
  }
}

function validateTasks(raw: unknown): FanoutTaskInput[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error("fanout 需要至少一个 task");
  if (raw.length > MAX_TASKS) throw new Error(`fanout 一次最多 ${MAX_TASKS} 个 task`);
  const seen = new Set<string>();
  const tasks: FanoutTaskInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") throw new Error("每个 task 需要是对象");
    const record = item as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    const prompt = typeof record.prompt === "string" ? record.prompt : "";
    if (!name) throw new Error("每个 task 需要非空 name");
    if (!prompt.trim()) throw new Error(`task ${name} 需要非空 prompt`);
    if (seen.has(name)) throw new Error(`重复的 task name: ${name}`);
    seen.add(name);
    const task: FanoutTaskInput = { name, prompt };
    if (typeof record.model === "string" && record.model.trim()) task.model = record.model.trim();
    if (typeof record.thinking === "string" && record.thinking.trim()) task.thinking = record.thinking.trim();
    if (typeof record.tools === "string" && record.tools.trim()) task.tools = record.tools.trim();
    if (typeof record.cwd === "string" && record.cwd.trim()) task.cwd = record.cwd.trim();
    tasks.push(task);
  }
  return tasks;
}

function formatResult(result: FanoutTaskResult): string {
  const text = result.text.trim();
  if (result.status === "completed") {
    return `## ${result.name}\n${text || "(empty report)"}`;
  }
  const header = `## ${result.name} (failed)`;
  const errorLine = result.error ? `ERROR: ${result.error}` : "ERROR: unknown";
  return text ? `${header}\n${errorLine}\n${text}` : `${header}\n${errorLine}`;
}

export default function fanoutExtension(pi: ExtensionAPI): void {
  pi.registerCommand("fanout", {
    description: "扇出 GitHub issue：worktree + pi 实现 + 右侧两个独立评审 pane + 两轴评审循环 + PR/closeout",
    handler: async (args, ctx) => {
      const { config, warning } = loadFanoutConfig(ctx.cwd);
      if (warning) tell(ctx, warning, "warning");
      const progress = (message: string) => {
        if (ctx.hasUI) ctx.ui.notify(message, "info");
      };
      progress("fanout 正在准备 worktree / npm ci…");
      const result = await launchFanout({
        cwd: ctx.cwd,
        args,
        config,
        extDir: EXT_DIR,
        onProgress: progress,
      });
      if (!result.ok) tell(ctx, result.message, "error");
      else if (ctx.hasUI) ctx.ui.notify(`fanout 已启动 ${result.launched.length} 个 ticket`, "info");
      pi.sendMessage(
        { customType: "fanout-launch", content: result.message, display: true },
        { triggerTurn: false },
      );
    },
  });

  pi.on("input", (event) => {
    const text = typeof event.text === "string" ? event.text : "";
    if (event.source === "extension") return { action: "continue" };
    if (!/^\[(fanout|pr)\]\s/.test(text.trimStart())) return { action: "continue" };
    if (text.includes(HANDOFF_MARKER)) return { action: "continue" };
    const handoff = loadHandoff();
    if (!handoff) return { action: "continue" };
    return { action: "transform", text: `${text}\n\n${handoff.trim()}` };
  });

  pi.registerTool({
    name: "fanout",
    label: "Fanout",
    description:
      "并行启动多个独立的只读 `pi -p` 子进程（各自独立上下文、可不同模型），返回每个子任务的最终报告与 token 用量。用于需要独立上下文并行检查的任务（评审流程本身用两个独立交互式 pi pane，不调用此工具）。",
    parameters: {
      type: "object",
      properties: {
        tasks: {
          type: "array",
          minItems: 1,
          maxItems: MAX_TASKS,
          description: "并行子任务列表",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "子任务名称，如 standards / spec" },
              prompt: { type: "string", description: "子任务完整 prompt（子进程看不到本会话上下文）" },
              model: { type: "string", description: "可选，provider/model，默认继承当前会话模型" },
              thinking: {
                type: "string",
                enum: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
                description: "可选思考档位",
              },
              tools: { type: "string", description: "可选工具白名单，默认 read,grep,find,ls,bash" },
              cwd: { type: "string", description: "可选工作目录（相对当前 cwd）" },
            },
            required: ["name", "prompt"],
          },
        },
      },
      required: ["tasks"],
      additionalProperties: false,
    },
    async execute(_toolCallId, params: unknown, signal: AbortSignal | undefined, _onUpdate: unknown, ctx: ExtensionContext) {
      const record = (params ?? {}) as Record<string, unknown>;
      const tasks = validateTasks(record.tasks);
      const results = await Promise.all(tasks.map((task) => runFanoutTask(task, { cwd: ctx.cwd, signal })));
      const text = results.map(formatResult).join("\n\n");
      const usage = sumUsage(results.map((result) => result.usage ?? emptyUsage()));
      return {
        content: [{ type: "text" as const, text }],
        details: {
          tasks: results.map((result) => ({
            name: result.name,
            model: result.model,
            status: result.status,
            turns: result.turns,
            exitCode: result.exitCode,
            error: result.error,
            usage: result.usage,
          })),
        },
        usage,
      };
    },
  });
}
