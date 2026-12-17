import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import type { FanoutConfig } from "./config.ts";
import { findExecutable } from "./fanout-runner.ts";

export interface ParsedFanoutArgs {
  tickets: number[];
  maxRounds: number;
}

export type ParseFanoutArgsResult =
  | { ok: true; value: ParsedFanoutArgs }
  | { ok: false; error: string };

export function parseFanoutArgs(raw: string): ParseFanoutArgsResult {
  const tokens = raw.trim().split(/\s+/).filter((token) => token.length > 0);
  const tickets: number[] = [];
  let roundsRaw: string | undefined;

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === "-r") {
      const next = tokens[index + 1];
      if (next === undefined) return { ok: false, error: "-r 需要一个整数，例如 `/fanout 28 -r 5`。" };
      roundsRaw = next;
      index += 1;
      continue;
    }
    if (token.startsWith("-r=")) {
      roundsRaw = token.slice(3);
      continue;
    }
    if (/^\d+$/.test(token)) {
      const ticket = Number(token);
      if (ticket <= 0) return { ok: false, error: `issue 编号需要正整数：${token}` };
      tickets.push(ticket);
      continue;
    }
    return { ok: false, error: `无法识别的参数：${token}。用法：/fanout <issue 编号...> [-r N]` };
  }

  if (tickets.length === 0) return { ok: false, error: "用法：/fanout <issue 编号...> [-r N]" };
  const unique = [...new Set(tickets)];

  let maxRounds = 3;
  if (roundsRaw !== undefined) {
    if (!/^-?\d+$/.test(roundsRaw)) return { ok: false, error: `-r 需要整数：${roundsRaw}` };
    const rounds = Number(roundsRaw);
    if (rounds <= 3) maxRounds = 3;
    else if (rounds <= 20) maxRounds = rounds;
    else {
      return {
        ok: false,
        error: `评审轮数过多（${rounds} 轮，超过 20）；请改用 -r 20 以内，或省略 -r 使用默认 3。`,
      };
    }
  }

  return { ok: true, value: { tickets: unique, maxRounds } };
}

export function makeSlug(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return slug || "issue";
}

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function runCommand(command: string, args: string[], options: { cwd?: string } = {}): Promise<CommandResult> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, args, {
        cwd: options.cwd,
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      resolve({ code: 127, stdout: "", stderr: error instanceof Error ? error.message : String(error) });
      return;
    }
    let stdout = "";
    let stderr = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      resolve({ code: 127, stdout, stderr: `${stderr}${error.message}` });
    });
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

function tail(text: string, max = 400): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return `…${trimmed.slice(-max)}`;
}

function substitute(template: string, values: Record<string, string>): string {
  let output = template;
  for (const [key, value] of Object.entries(values)) {
    output = output.replaceAll(`{{${key}}}`, value);
  }
  return output;
}

export interface FanoutPlan {
  ticket: number;
  title: string;
  slug: string;
  branch: string;
  worktree: string;
  implPort: number;
  reviewPort: number;
  stateDir: string;
}

export interface LaunchOptions {
  cwd: string;
  args: string;
  config: FanoutConfig;
  extDir: string;
  onProgress?: (message: string) => void;
}

export interface LaunchedTicket {
  ticket: number;
  branch: string;
  worktree: string;
  windowId: string;
  implBlock: string;
  controlBlock: string;
  stateDir: string;
}

export interface LaunchResult {
  ok: boolean;
  message: string;
  launched: LaunchedTicket[];
}

function fail(message: string, launched: LaunchedTicket[] = []): LaunchResult {
  return { ok: false, message, launched };
}

interface IssuePrecheck {
  ok: true;
  issue: { number: number; title: string };
}

async function readIssue(repoRoot: string, ticket: number): Promise<IssuePrecheck | { ok: false; error: string }> {
  const result = await runCommand(
    "gh",
    ["issue", "view", String(ticket), "--json", "number,title,body,labels,blockedBy"],
    { cwd: repoRoot },
  );
  if (result.code !== 0) return { ok: false, error: `读取 issue #${ticket} 失败：${tail(result.stderr)}` };
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(result.stdout) as Record<string, unknown>;
  } catch {
    return { ok: false, error: `读取 issue #${ticket} 返回了无法解析的 JSON` };
  }
  const blockedBy = (data.blockedBy ?? {}) as Record<string, unknown>;
  const nodes = Array.isArray(blockedBy.nodes) ? (blockedBy.nodes as Array<Record<string, unknown>>) : [];
  const openBlockers = nodes.filter((node) => node?.state === "OPEN").map((node) => node?.number);
  if (openBlockers.length > 0) {
    return {
      ok: false,
      error: `issue #${ticket} 仍有未关闭的 blocker：${openBlockers.map((number) => `#${String(number)}`).join(", ")}，不要硬做。`,
    };
  }
  return { ok: true, issue: { number: ticket, title: String(data.title ?? "") } };
}

function buildRunControlScript(options: {
  extDir: string;
  plan: FanoutPlan;
  implBlock: string;
  mainBlock: string;
  maxRounds: number;
  config: FanoutConfig;
}): string {
  const { extDir, plan, implBlock, mainBlock, maxRounds, config } = options;
  return `#!/bin/bash
exec bash '${extDir}/scripts/ticket-control.sh' \\
  --ticket '${plan.ticket}' --worktree '${plan.worktree}' --branch '${plan.branch}' \\
  --impl-block '${implBlock}' --impl-port '${plan.implPort}' \\
  --review-port '${plan.reviewPort}' --state-dir '${plan.stateDir}' \\
  --notify-block '${mainBlock}' --max-rounds '${maxRounds}' \\
  --review-engine '${config.review.engine}' \\
  --standards-model '${config.review.models.standards}' \\
  --spec-model '${config.review.models.spec}' \\
  --standards-thinking '${config.review.thinking.standards}' \\
  --spec-thinking '${config.review.thinking.spec}'
`;
}

function buildMetaEnv(options: {
  plan: FanoutPlan;
  repoSlug: string;
  windowId: string;
  implBlock: string;
  controlBlock: string;
  mainBlock: string;
  mainWindowId: string;
  config: FanoutConfig;
}): string {
  const { plan, repoSlug, windowId, implBlock, controlBlock, mainBlock, mainWindowId, config } = options;
  const entries: Array<[string, string | number]> = [
    ["ticket", plan.ticket],
    ["repo", repoSlug],
    ["branch", plan.branch],
    ["worktree", plan.worktree],
    ["window_id", windowId],
    ["tab_label", `ticket-${plan.ticket}`],
    ["impl_block", implBlock],
    ["control_block", controlBlock],
    ["impl_port", plan.implPort],
    ["review_port", plan.reviewPort],
    ["state_dir", plan.stateDir],
    ["main_block", mainBlock],
    ["main_window_id", mainWindowId],
    ["review_engine", config.review.engine],
    ["standards_model", config.review.models.standards],
    ["spec_model", config.review.models.spec],
    ["standards_thinking", config.review.thinking.standards],
    ["spec_thinking", config.review.thinking.spec],
  ];
  return `${entries.map(([key, value]) => `${key}=${value}`).join("\n")}\n`;
}

export async function launchFanout(options: LaunchOptions): Promise<LaunchResult> {
  const { cwd, config, extDir } = options;
  const parsed = parseFanoutArgs(options.args);
  if (!parsed.ok) return fail(parsed.error);
  const { tickets, maxRounds } = parsed.value;
  const progress = (message: string) => options.onProgress?.(message);

  const required = ["gh", "git", "npm", "jq", "rex", "pi"];
  if (config.review.engine === "claude") required.push("claude");
  for (const command of required) {
    if (!findExecutable(command)) return fail(`缺少必需命令：${command}`);
  }

  const repoRootResult = await runCommand("git", ["rev-parse", "--show-toplevel"], { cwd });
  if (repoRootResult.code !== 0) return fail("当前目录不是 git 仓库");
  const repoRoot = repoRootResult.stdout.trim();
  const repoName = path.basename(repoRoot);

  const status = await runCommand("git", ["-C", repoRoot, "status", "--porcelain", "--untracked-files=no"]);
  if (status.code !== 0) return fail(`git status 失败：${tail(status.stderr)}`);
  if (status.stdout.trim().length > 0) return fail("主仓库有未提交的已跟踪改动；请先清理再派发。");

  const mainRef = await runCommand("git", ["-C", repoRoot, "rev-parse", "--verify", "main"]);
  if (mainRef.code !== 0) return fail("本地不存在 main 分支。");

  const extensionCommitted = await runCommand("git", [
    "-C",
    repoRoot,
    "cat-file",
    "-e",
    "main:.pi/extensions/pi-fanout/package.json",
  ]);
  if (extensionCommitted.code !== 0) {
    return fail("main 尚未包含 .pi/extensions/pi-fanout；请先把 pi-fanout 扩展提交到 main 再派发。");
  }

  const slugResult = await runCommand("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"], {
    cwd: repoRoot,
  });
  if (slugResult.code !== 0) return fail(`gh repo view 失败：${tail(slugResult.stderr)}`);
  const repoSlug = slugResult.stdout.trim();

  const whoResult = await runCommand("rex", ["whoami", "--json"], { cwd });
  if (whoResult.code !== 0) return fail(`rex whoami 失败：${tail(whoResult.stderr)}`);
  let who: Record<string, unknown>;
  try {
    who = JSON.parse(whoResult.stdout) as Record<string, unknown>;
  } catch {
    return fail("rex whoami 返回了无法解析的 JSON");
  }
  const mainBlock = typeof who.block_id === "string" ? who.block_id : "";
  const mainWindowId = typeof who.window_id === "string" ? who.window_id : "";
  if (!mainBlock) return fail("无法获取当前 Rex pane（REX_BLOCK 缺失）；请在 Rex pane 内的 pi 会话中使用 /fanout。");

  // Read every issue and validate before touching the repo.
  const plans: FanoutPlan[] = [];
  const titles: Record<number, string> = {};
  for (let index = 0; index < tickets.length; index += 1) {
    const ticket = tickets[index];
    const issueResult = await readIssue(repoRoot, ticket);
    if (!issueResult.ok) return fail(issueResult.error);
    const issue = issueResult.issue;
    titles[ticket] = issue.title;
    const slug = makeSlug(issue.title);
    const branch = `feat/${ticket}-${slug}`;
    const worktree = path.join(path.dirname(repoRoot), `${repoName}-${ticket}`);
    const stateDir = `/tmp/fanout-${repoName}-${ticket}`;
    if (fs.existsSync(worktree)) return fail(`worktree 路径已存在：${worktree}`);
    const branchCheck = await runCommand("git", [
      "-C",
      repoRoot,
      "show-ref",
      "--verify",
      "--quiet",
      `refs/heads/${branch}`,
    ]);
    if (branchCheck.code === 0) return fail(`分支已存在：${branch}`);
    plans.push({
      ticket,
      title: issue.title,
      slug,
      branch,
      worktree,
      implPort: 3100 + index + 1,
      reviewPort: 3200 + index + 1,
      stateDir,
    });
  }

  // Create worktrees.
  for (const plan of plans) {
    progress(`创建 worktree ${plan.worktree}…`);
    const addResult = await runCommand("git", [
      "-C",
      repoRoot,
      "worktree",
      "add",
      plan.worktree,
      "-b",
      plan.branch,
      "main",
    ]);
    if (addResult.code !== 0) {
      return fail(`创建 worktree 失败（ticket #${plan.ticket}）：${tail(addResult.stderr)}`);
    }
  }

  // npm ci in parallel.
  progress(`并行运行 npm ci（${plans.length} 个 worktree）…`);
  const ciResults = await Promise.all(plans.map((plan) => runCommand("npm", ["ci"], { cwd: plan.worktree })));
  for (let index = 0; index < plans.length; index += 1) {
    if (ciResults[index].code !== 0) {
      return fail(`npm ci 失败（ticket #${plans[index].ticket}）：${tail(ciResults[index].stderr)}；已停止，未启动 tab。`);
    }
  }

  // Copy the pi package skill cache into each worktree when missing.
  const gitCacheSource = path.join(repoRoot, ".pi", "git");
  for (const plan of plans) {
    const destination = path.join(plan.worktree, ".pi", "git");
    if (fs.existsSync(gitCacheSource) && !fs.existsSync(destination)) {
      fs.mkdirSync(destination, { recursive: true });
      const copyResult = await runCommand("cp", ["-R", `${gitCacheSource}/.`, `${destination}/`]);
      if (copyResult.code !== 0) {
        return fail(`复制 .pi/git 到 worktree 失败（ticket #${plan.ticket}）：${tail(copyResult.stderr)}`);
      }
    }
  }

  // Start one Rex window per ticket.
  const launched: LaunchedTicket[] = [];
  const failures: string[] = [];
  for (const plan of plans) {
    const ticket = plan.ticket;
    progress(`创建 Rex tab 与控制 pane（ticket #${ticket}）…`);
    fs.rmSync(plan.stateDir, { recursive: true, force: true });
    fs.mkdirSync(plan.stateDir, { recursive: true });

    const implementTemplate = fs.readFileSync(path.join(extDir, "prompts", "implement.md"), "utf8");
    const implementPrompt = substitute(implementTemplate, {
      TICKET: String(ticket),
      WORKTREE: plan.worktree,
      BRANCH: plan.branch,
      IMPL_PORT: String(plan.implPort),
    });
    const implementPromptPath = path.join(plan.stateDir, "implement.prompt");
    fs.writeFileSync(implementPromptPath, implementPrompt);

    const windowResult = await runCommand(
      "rex",
      [
        "window",
        "new",
        `ticket-${ticket}`,
        "-c",
        plan.worktree,
        "--focus=false",
        "--json",
        "--",
        "sh",
        "-c",
        `exec pi --approve --name ticket-${ticket} "$(cat '${implementPromptPath}')"`,
      ],
      { cwd },
    );
    if (windowResult.code !== 0) {
      failures.push(`ticket #${ticket} 创建 Rex tab 失败：${tail(windowResult.stderr)}`);
      continue;
    }
    let created: Record<string, unknown>;
    try {
      created = JSON.parse(windowResult.stdout) as Record<string, unknown>;
    } catch {
      failures.push(`ticket #${ticket} 创建 Rex tab 返回无法解析的 JSON`);
      continue;
    }
    const windowId = typeof created.window_id === "string" ? created.window_id : "";
    const blockIds = Array.isArray(created.block_ids) ? (created.block_ids as unknown[]) : [];
    const implBlock = typeof blockIds[0] === "string" ? (blockIds[0] as string) : "";
    if (!windowId || !implBlock) {
      failures.push(`ticket #${ticket} 创建 Rex tab 未返回 window_id / block_ids[0]`);
      continue;
    }

    const controlScript = buildRunControlScript({
      extDir,
      plan,
      implBlock,
      mainBlock,
      maxRounds,
      config,
    });
    const controlScriptPath = path.join(plan.stateDir, "run-control.sh");
    fs.writeFileSync(controlScriptPath, controlScript);

    const controlResult = await runCommand(
      "rex",
      [
        "split",
        "-b",
        implBlock,
        "--split=below",
        "--ratio=25",
        "--label",
        `control-${ticket}`,
        "--focus=false",
        "-c",
        plan.worktree,
        "--json",
        "--",
        "sh",
        "-c",
        `bash '${controlScriptPath}'; echo; exec bash`,
      ],
      { cwd },
    );
    if (controlResult.code !== 0) {
      failures.push(`ticket #${ticket} 创建控制 pane 失败：${tail(controlResult.stderr)}`);
      continue;
    }
    let control: Record<string, unknown>;
    try {
      control = JSON.parse(controlResult.stdout) as Record<string, unknown>;
    } catch {
      failures.push(`ticket #${ticket} 创建控制 pane 返回无法解析的 JSON`);
      continue;
    }
    const controlBlockIds = Array.isArray(control.block_ids) ? (control.block_ids as unknown[]) : [];
    const controlBlock = typeof controlBlockIds[0] === "string" ? (controlBlockIds[0] as string) : "";
    if (!controlBlock) {
      failures.push(`ticket #${ticket} 创建控制 pane 未返回 block_ids[0]`);
      continue;
    }

    fs.writeFileSync(
      path.join(plan.stateDir, "meta.env"),
      buildMetaEnv({
        plan,
        repoSlug,
        windowId,
        implBlock,
        controlBlock,
        mainBlock,
        mainWindowId,
        config,
      }),
    );

    launched.push({
      ticket,
      branch: plan.branch,
      worktree: plan.worktree,
      windowId,
      implBlock,
      controlBlock,
      stateDir: plan.stateDir,
    });
  }

  const lines: string[] = [];
  if (launched.length > 0) {
    lines.push(`fanout 已启动 ${launched.length} 个 ticket：`);
    for (const item of launched) {
      lines.push(
        `#${item.ticket}  tab=ticket-${item.ticket}  branch=${item.branch}  worktree=${item.worktree}  impl_block=${item.implBlock}  control_block=${item.controlBlock}  state_dir=${item.stateDir}`,
      );
    }
  }
  if (failures.length > 0) {
    lines.push(`未完成：`);
    lines.push(...failures);
  }
  if (launched.length === 0 && failures.length === 0) lines.push("fanout 未启动任何 ticket。");
  return {
    ok: failures.length === 0,
    message: lines.join("\n"),
    launched,
  };
}
