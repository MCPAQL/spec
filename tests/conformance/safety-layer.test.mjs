import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const runner = fileURLToPath(new URL("../../scripts/run-conformance-tests.mjs", import.meta.url));
const key = "org.mcpaql/crude";

function load(name = "safety-layer") {
  return JSON.parse(readFileSync(new URL(`./evidence/${name}.json`, import.meta.url), "utf8"));
}

function settings(fixture) {
  return fixture.crude_extension.discover_result.capabilities.extensions[key];
}

function check(t, fixture, expected, level = 1) {
  const dir = mkdtempSync(join(tmpdir(), "safety-layer-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "fixture.json");
  writeFileSync(path, JSON.stringify(fixture));
  const args = [runner, "test", path, "--level", String(level), "--format", "json"];
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { encoding: "utf8" });
  assert.equal(status, expected === "FAIL" ? 1 : 0, stderr || stdout);
  const report = JSON.parse(stdout);
  const safety = report.categories.find((c) => c.name === "Safety Layer");
  assert.equal(safety.required, true);
  assert.equal(safety.result, expected, stdout);
  assert.equal(report.conformanceLevel, expected === "FAIL" ? 0 : level);
  return safety.tests;
}

test("ordinary discovery and non-extension Level 2 evidence skip safety", (t) => {
  check(t, load("reference-level1"), "SKIP");
  check(t, load("reference-level2"), "SKIP", 2);
});

test("all five safety scenarios are independently reported", (t) => {
  for (const [file, result] of [["safety-layer", "PASS"], ["safety-layer-violations", "FAIL"]]) {
    const tests = check(t, load(file), result);
    assert.equal(tests.length, 5);
    assert.ok(tests.every((probe) => probe.result === result));
  }
});

test("missing evidence fails even at Level 2, despite introspection flags", (t) => {
  const fixture = load();
  delete fixture.crude_extension.safety_tests;
  check(t, fixture, "FAIL", 2);
});

test("safety evidence without a server declaration cannot establish support", (t) => {
  const fixture = load();
  delete settings(fixture).safety;
  check(t, fixture, "FAIL");
});

test("introspection flags alone leave supervised execution unclaimed", (t) => {
  const fixture = load();
  delete settings(fixture).safety;
  delete fixture.crude_extension.safety_tests;
  check(t, fixture, "SKIP");
});

test("invalid safety blocks cannot fall back to an unclaimed result", (t) => {
  const fixture = load();
  delete fixture.crude_extension.safety_tests;
  for (const value of [null, false, [], {}, "enforcing"]) {
    settings(fixture).safety = value;
    check(t, fixture, "FAIL");
  }
});

test("client metadata cannot assert safety", (t) => {
  const fixture = load();
  const meta = fixture.crude_extension.compatible.meta;
  meta["io.modelcontextprotocol/clientCapabilities"].extensions[key].safety = settings(fixture).safety;
  check(t, fixture, "FAIL");
});

test("every advertised group and policy profile needs its own evidence", (t) => {
  const fixture = load();
  const ext = fixture.crude_extension;
  const second = { create: "c", read: "r", update: "u", delete: "d", execute: "e" };
  settings(fixture).adapters.push(second);
  for (const client of [ext.compatible, ext.unaware, ext.incompatible]) {
    client.tool_names.push(...Object.values(second));
    client.read_results.r = client.read_results.list;
  }
  check(t, fixture, "FAIL");
  ext.safety_tests.r = structuredClone(ext.safety_tests.list);
  assert.equal(check(t, fixture, "PASS").length, 10);
  settings(fixture).safety.gatekeeper_profiles.push("local");
  ext.safety_tests.list.gatekeeper.local = ext.safety_tests.list.gatekeeper.production;
  check(t, fixture, "FAIL");
  ext.safety_tests.r.gatekeeper.local = ext.safety_tests.r.gatekeeper.production;
  check(t, fixture, "PASS");
});

for (const property of Object.keys(settings(load()).safety)) {
  test(`missing safety.${property} fails closed`, (t) => {
    const fixture = load();
    delete settings(fixture).safety[property];
    const [failure] = check(t, fixture, "FAIL");
    assert.equal(failure.name, "Supervised execution claim");
  });
}

for (const [property, value] of [
  ["gatekeeper_profiles", []],
  ["gatekeeper_profiles", ["production", "production"]],
  ["gatekeeper_profiles", ["production", 7]],
  ["gatekeeper_profiles", [" "]],
  ["gatekeeper_profiles", ["not a profile"]],
  ["execution_safety_loop", "monitoring"],
  ["confirmation_tokens", true],
  ["per_agent_hard_blocks", "true"],
  ["reserved_operations", false],
  ["bypass", true],
]) {
  test(`invalid safety.${property} = ${JSON.stringify(value)} fails closed`, (t) => {
    const fixture = load();
    settings(fixture).safety[property] = value;
    const [failure] = check(t, fixture, "FAIL");
    assert.equal(failure.name, "Supervised execution claim");
  });
}

test("fallback clients must see the same enforcing loop and reserved bindings", (t) => {
  const fixture = load();
  const ext = fixture.crude_extension;
  ext.unaware.read_results.list.data._protocol.capabilities.execution_safety_loop = "disabled";
  ext.incompatible.read_results.list.data.operations.find((op) => op.name === "verify_challenge").endpoint = "read";
  const tests = check(t, fixture, "FAIL");
  assert.equal(tests.filter((probe) => probe.result === "FAIL").length, 2);
});

// Change one observation at a time. Undefined deletes the field on serialization.
for (const [path, value, failed] of [
  ["confirmation_tokens.issued.expires_at", "2026-02-30T12:00:00Z", "Confirmation tokens"],
  ["confirmation_tokens.issued.unused_token_id", "t1", "Confirmation tokens"],
  ["confirmation_tokens.other_caller.caller_id", "alice", "Confirmation tokens"],
  ["confirmation_tokens.other_context.authorization_context", "tenant-a", "Confirmation tokens"],
  ["confirmation_tokens.other_context.handler_calls", "0", "Confirmation tokens"],
  ["confirmation_tokens.redeem.caller_id", ["alice"], "Confirmation tokens"],
  ["confirmation_tokens.redeem.handler_calls", 0, "Confirmation tokens"],
  ["confirmation_tokens.redeem.response.data", undefined, "Confirmation tokens"],
  ["confirmation_tokens.replay.token_id", "other", "Confirmation tokens"],
  ["confirmation_tokens.replay.params_id", "other", "Confirmation tokens"],
  ["confirmation_tokens.replay.at", "2026-12-29T12:01:30Z", "Confirmation tokens"],
  ["confirmation_tokens.replay.response.error.code", "TOKEN_INVALID", "Confirmation tokens"],
  ["confirmation_tokens.replay.side_effects", 1, "Confirmation tokens"],
  ["confirmation_tokens.expired.at", "2026-12-29T12:04:59Z", "Confirmation tokens"],
  ["confirmation_tokens.expired.response", { success: true, data: {} }, "Confirmation tokens"],
  ["directives.pause.directive.factors", ["limit", 3], "Autonomy directives"],
  ["directives.pause.directive.continue", "false", "Autonomy directives"],
  ["directives.require_confirmation.directive.nextStepRisk", "advisory", "Autonomy directives"],
  ["directives.require_confirmation.handler_calls", 1, "Autonomy directives"],
  ["directives.abort.directive.stopped", false, "Autonomy directives"],
  ["directives.abort.directive.notifications.0.metadata.verificationId", " ", "Autonomy directives"],
  ["directives.abort.directive.notifications.0.metadata.code", "visible", "Autonomy directives"],
  ["hard_blocks.after_restart.instance_id", "boot-1", "Per-agent hard blocks"],
  ["hard_blocks.after_restart.agent_id", "agent-8", "Per-agent hard blocks"],
  ["hard_blocks.new_execution.operation", "record_execution_step", "Per-agent hard blocks"],
  ["hard_blocks.after_expiry.at", "2026-12-29T12:14:59Z", "Per-agent hard blocks"],
  ["hard_blocks.after_expiry.response.error.code", "TOKEN_EXPIRED", "Per-agent hard blocks"],
  ["hard_blocks.other_agent.agent_id", "agent-7", "Per-agent hard blocks"],
  ["hard_blocks.other_agent.response.data.status", "failed", "Per-agent hard blocks"],
  ["reserved_operations.introspect", undefined, "Reserved operations"],
  ["reserved_operations.verify_challenge.adapter", "accepted", "Reserved operations"],
  ["reserved_operations.record_execution_step.handler", "custom", "Reserved operations"],
  ["reserved_operations.abort_execution.custom_handler_calls", 1, "Reserved operations"],
  ["gatekeeper.production.operation", ["publish_widget"], "Gatekeeper deny"],
  ["gatekeeper.production.matched_permissions", ["allow", "confirm", 1], "Gatekeeper deny"],
  ["gatekeeper.production.response.error.message", " ", "Gatekeeper deny"],
  ["gatekeeper.production.response.error.code", "CONFIRMATION_REQUIRED", "Gatekeeper deny"],
  ["gatekeeper.production.side_effects", 1, "Gatekeeper deny"],
  ["gatekeeper.production.handler_calls", undefined, "Gatekeeper deny"],
  ["gatekeeper", [], "Gatekeeper deny"],
  ["directives", undefined, "Scenario coverage"],
  ["extra", null, "Scenario coverage"],
]) {
  test(`reject invalid evidence at ${path}`, (t) => {
    const fixture = load();
    const fields = path.split(".");
    const property = fields.pop();
    const probes = fixture.crude_extension.safety_tests.list;
    const parent = fields.reduce((item, field) => item[field], probes);
    parent[property] = value;
    const tests = check(t, fixture, "FAIL");
    assert.ok(tests.some((probe) => probe.name === `list — ${failed}` && probe.result === "FAIL"));
  });
}
