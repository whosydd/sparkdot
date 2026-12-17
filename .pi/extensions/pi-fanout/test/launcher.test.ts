import assert from "node:assert/strict";
import test from "node:test";
import { makeSlug, parseFanoutArgs } from "../src/launcher.ts";

test("parseFanoutArgs: single and multiple tickets with default rounds", () => {
  assert.deepEqual(parseFanoutArgs("28"), { ok: true, value: { tickets: [28], maxRounds: 3 } });
  assert.deepEqual(parseFanoutArgs("28 29"), { ok: true, value: { tickets: [28, 29], maxRounds: 3 } });
  assert.deepEqual(parseFanoutArgs("28 28"), { ok: true, value: { tickets: [28], maxRounds: 3 } });
});

test("parseFanoutArgs: -r rules match the dispatch contract", () => {
  for (const raw of ["28 -r 3", "28 -r 2", "28 -r=3"]) {
    assert.deepEqual(parseFanoutArgs(raw), { ok: true, value: { tickets: [28], maxRounds: 3 } }, raw);
  }
  assert.deepEqual(parseFanoutArgs("28 -r 5"), { ok: true, value: { tickets: [28], maxRounds: 5 } });
  assert.deepEqual(parseFanoutArgs("28 -r=20"), { ok: true, value: { tickets: [28], maxRounds: 20 } });

  const tooMany = parseFanoutArgs("28 -r 21");
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.ok ? "" : tooMany.error, /评审轮数过多/);

  const bad = parseFanoutArgs("28 -r abc");
  assert.equal(bad.ok, false);
  assert.match(bad.ok ? "" : bad.error, /-r 需要整数/);

  const missing = parseFanoutArgs("28 -r");
  assert.equal(missing.ok, false);
});

test("parseFanoutArgs: rejects empty and unknown arguments", () => {
  assert.equal(parseFanoutArgs("").ok, false);
  assert.equal(parseFanoutArgs("   ").ok, false);
  const unknown = parseFanoutArgs("28 --fast");
  assert.equal(unknown.ok, false);
  assert.match(unknown.ok ? "" : unknown.error, /无法识别的参数/);
  assert.equal(parseFanoutArgs("0").ok, false);
});

test("makeSlug mirrors the shell slug rules", () => {
  assert.equal(makeSlug("Add Redis caching to the session store"), "add-redis-caching-to-the-session-store");
  assert.equal(makeSlug("修复 订单 价格 & 结算"), "issue");
  assert.equal(makeSlug("A".repeat(60)), "a".repeat(40));
  assert.equal(makeSlug("Foo / Bar -- Baz!"), "foo-bar-baz");
});
