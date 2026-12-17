import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";
import fanoutExtension from "../src/index.ts";

interface RegisteredCommand {
  description?: string;
  handler: (args: string, ctx: unknown) => Promise<void>;
}

interface InputEvent {
  type: "input";
  text: string;
  source: "interactive" | "rpc" | "extension";
}

function setup() {
  const commands: Record<string, RegisteredCommand> = {};
  const tools: Record<string, unknown> = {};
  const inputHandlers: Array<(event: InputEvent, ctx: never) => unknown> = [];
  const sentMessages: Array<{ message: { customType?: string; content?: unknown; display?: boolean }; options?: unknown }> = [];
  const fakePi = {
    registerCommand(name: string, options: RegisteredCommand) {
      commands[name] = options;
    },
    registerTool(tool: { name: string }) {
      tools[tool.name] = tool;
    },
    on(event: string, handler: (event: InputEvent, ctx: never) => unknown) {
      if (event === "input") inputHandlers.push(handler);
    },
    sendMessage(message: { customType?: string; content?: unknown; display?: boolean }, options?: unknown) {
      sentMessages.push({ message, options });
    },
  };
  fanoutExtension(fakePi as never);
  return { commands, tools, inputHandlers, sentMessages };
}

test("extension registers the fanout command, input hook and fanout tool", () => {
  const { commands, tools, inputHandlers } = setup();
  assert.ok(commands.fanout, "command fanout registered");
  assert.ok(tools.fanout, "tool fanout registered");
  assert.equal(inputHandlers.length, 1);
});

test("command reports usage for invalid arguments without injecting the workflow file", async () => {
  const { commands, sentMessages } = setup();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "fanout-cmd-"));
  await commands.fanout.handler("", { cwd, hasUI: false });
  assert.equal(sentMessages.length, 1);
  assert.equal(sentMessages[0].message.customType, "fanout-launch");
  assert.match(String(sentMessages[0].message.content), /用法：\/fanout <issue 编号\.\.\.> \[-r N\]/);
  assert.deepEqual(sentMessages[0].options, { triggerTurn: false });
});

test("input hook appends compact handoff instructions only to [fanout]/[pr] notifications", () => {
  const { inputHandlers } = setup();
  const handler = inputHandlers[0];

  const fanout = handler(
    { type: "input", text: "[fanout] ticket #28 开发完成且评审通过（status=clean, ...）", source: "interactive" },
    {} as never,
  ) as { action: string; text?: string };
  assert.equal(fanout.action, "transform");
  assert.ok(fanout.text?.startsWith("[fanout] ticket #28"));
  assert.match(fanout.text ?? "", /<!-- fanout-handoff -->/);
  assert.match(fanout.text ?? "", /pr-closeout\.sh/);
  assert.doesNotMatch(fanout.text ?? "", /\{\{FANOUT_DIR\}\}/);
  assert.ok((fanout.text ?? "").length < 9000, "handoff stays compact");

  const pr = handler({ type: "input", text: "[pr] ticket #28 PR #12 已合并（merge=abc）", source: "interactive" }, {} as never) as {
    action: string;
    text?: string;
  };
  assert.equal(pr.action, "transform");

  const normal = handler({ type: "input", text: "帮我看看 [fanout] 这个扩展", source: "interactive" }, {} as never);
  assert.deepEqual(normal, { action: "continue" });

  const already = handler(
    { type: "input", text: "[fanout] ticket #28 status=clean\n\n<!-- fanout-handoff -->\n...", source: "interactive" },
    {} as never,
  );
  assert.deepEqual(already, { action: "continue" });

  const extensionSent = handler({ type: "input", text: "[fanout] something", source: "extension" }, {} as never);
  assert.deepEqual(extensionSent, { action: "continue" });
});
