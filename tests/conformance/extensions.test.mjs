import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Ajv from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const json = (path) => JSON.parse(read(path));
const suite = json("tests/conformance/extensions/crude.json");
const schema = json("tests/conformance/extensions/scenarios.schema.json");
const { extension: key, requirements } = suite;
const evidence = (file) => `tests/conformance/evidence/${file}`;
const clientKey = "io.modelcontextprotocol/clientCapabilities";

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
function register(name) {
  const schema = json(`schemas/${name}.schema.json`);
  ajv.addSchema(schema);
  return schema.$id;
}
const extension = register("crude-extension");
const discovery = ajv.getSchema(`${extension}#/$defs/DiscoverResult`);
const clientMeta = ajv.getSchema(`${extension}#/$defs/RequestMeta`);
const introspection = ajv.getSchema(register("introspection-response"));
const result = ajv.getSchema(register("operation-result"));
const argument = ajv.getSchema(register("operation-input"));
const manifest = ajv.compile(schema);
assert.ok(manifest(suite), ajv.errorsText(manifest.errors));

// Run the public CLI so the proposal and the fixture suite use the same verdicts.
function category(file, name, expected) {
  const runner = fileURLToPath(new URL("scripts/run-conformance-tests.mjs", root));
  const path = fileURLToPath(new URL(evidence(file), root));
  const args = [runner, "test", path, "--category", name, "--format", "json"];
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { encoding: "utf8" });
  assert.equal(status, expected === "FAIL" ? 1 : 0, stderr || stdout);
  const [item] = JSON.parse(stdout).categories;
  assert.equal(item.name, name);
  assert.equal(item.result, expected);
  return item.tests;
}

function active(server, probe) {
  if (!discovery(server) || !clientMeta(probe.meta)) return false;
  const names = server.capabilities.extensions[key].adapters.flatMap(Object.values);
  return new Set(names).size === names.length && names.every((name) => probe.tool_names.includes(name));
}

function negotiate({ fixture, cases }) {
  assert.deepEqual(cases.map((c) => c.change ?? c.client), [
    "compatible", "unaware", "incompatible", ...schema.$defs.negotiation.properties.cases.items.properties.change.enum,
  ]);
  for (const { client, change, expect } of cases) {
    const ext = json(evidence(fixture)).crude_extension;
    const server = ext.discover_result;
    const settings = server.capabilities.extensions[key];
    const [group] = settings.adapters;
    const probe = ext[client];
    if (change === "unknown-setting") settings.future = true;
    if (change === "missing-server") delete server.capabilities.extensions[key];
    if (change === "duplicate-binding") group.execute = group.read;
    if (change === "wrong-case") group.read = group.read.toUpperCase();
    if (change === "client-safety") probe.meta[clientKey].extensions[key].safety = {};
    assert.equal(active(server, probe), expect, change ?? client);
  }
}

function fallback({ pass, fail }) {
  category(pass, "CRUDE Extension", "PASS");
  const [failure] = category(fail, "CRUDE Extension", "FAIL");
  assert.match(failure.detail, /unaware.*tools\/list/);
  const { compatible, unaware, incompatible } = json(evidence(pass)).crude_extension;
  for (const probe of [unaware, incompatible]) {
    assert.deepEqual(probe.read_results, compatible.read_results);
  }
}

function envelopes({ cases }) {
  const branches = new Set();
  for (const { arguments: input, result: outer, expect } of cases) {
    const value = outer.structuredContent;
    assert.deepEqual(JSON.parse(outer.content[0].text), value);
    assert.equal(result(value), expect, ajv.errorsText(result.errors));
    assert.equal(outer.isError, false);
    assert.equal(input.operation, "get_widget");
    if (!expect) {
      assert.ok(value.success && value.data && value.error);
      branches.add("mixed");
    } else if (value.success) {
      assert.equal(value.data.widget_id, input.params.widget_id);
      branches.add("success");
    } else {
      assert.equal(value.error.code, "NOT_FOUND_RESOURCE");
      branches.add("recoverable");
    }
  }
  assert.deepEqual(branches, new Set(["success", "recoverable", "mixed"]));
}

function catalog({ fixture }) {
  category(fixture, "Introspection Fidelity", "PASS");
  const { crude_extension: ext, introspection: data, accepted_parameters: accepted } = json(evidence(fixture));
  const [group] = ext.discover_result.capabilities.extensions[key].adapters;
  assert.deepEqual(ext.compatible.read_results[group.read], data.operations_list);
  const operations = data.operations_list.data.operations;
  assert.ok(operations.some((op) => op.name === "introspect" && op.endpoint === "read"));
  assert.deepEqual(data.operation_details.map((op) => op.name).sort(), operations.map((op) => op.name).sort());
  for (const detail of data.operation_details) {
    assert.equal(detail.endpoint, operations.find((op) => op.name === detail.name).endpoint);
    assert.equal(detail.mcpTool, group[detail.endpoint]);
    assert.deepEqual(detail.parameters.map((p) => p.name).sort(), [...accepted[detail.name]].sort());
    assert.ok(introspection({ success: true, data: { operation: detail } }), detail.name);
  }
}

function handles({ post, issued, probes, observations }) {
  const { method, params } = post.body;
  assert.equal(params._meta["io.modelcontextprotocol/protocolVersion"], suite.protocolVersion);
  assert.deepEqual(params._meta[clientKey], {});
  assert.deepEqual(post.headers, {
    "MCP-Protocol-Version": suite.protocolVersion,
    "Mcp-Method": method,
    "Mcp-Name": params.name,
  });
  assert.deepEqual(probes.map((p) => p.change), schema.$defs.handles.properties.probes.items.properties.change.enum);
  for (const p of probes) {
    assert.notEqual(p.worker, issued.worker);
    assert.ok(argument({ ...params.arguments, params: p.params }));
    const id = p.params.execution_id;
    const violations = {
      caller: p.caller !== issued.caller,
      context: p.context !== issued.context,
      permission: !p.authorized,
      missing: id === undefined,
      unknown: id !== undefined && id !== issued.execution_id,
      revoked: p.revoked,
      expiry: p.elapsedMs >= issued.ttlMs,
    };
    const failures = Object.keys(violations).filter((k) => violations[k]);
    assert.deepEqual(failures, p.change === "resume" ? [] : [p.change]);
    const allowed = failures.length === 0;
    assert.equal(p.expect, allowed ? "running" : "reject");
    const { response, handler_calls, side_effects } = observations[p.observed];
    assert.equal(response.success, allowed, p.change);
    assert.equal(side_effects, 0);
    assert.equal(handler_calls, allowed ? 1 : 0);
    if (allowed) {
      assert.equal(response.data.execution_id, issued.execution_id);
      assert.equal(response.data.status, "running");
    } else {
      assert.deepEqual(response.error, { code: "PERMISSION_DENIED", message: "Cannot inspect execution" });
    }
  }
}

function safety({ pass, fail }) {
  for (const [file, expected] of [[pass, "PASS"], [fail, "FAIL"]]) {
    const ext = json(evidence(file)).crude_extension;
    const settings = ext.discover_result.capabilities.extensions[key];
    assert.equal(settings.revision, "1.1.0");
    assert.equal(ext.compatible.meta[clientKey].extensions[key].revision, "1.0.0");
    const checks = category(file, "Safety Layer", expected);
    assert.equal(checks.length, 5 * settings.adapters.length);
    for (const probe of checks) assert.equal(probe.result, expected, probe.name);
  }
}

function supervision({ fixture, cases }) {
  assert.deepEqual(cases.map((c) => c.change), schema.$defs.supervision.properties.cases.items.properties.change.enum);
  for (const { change, expect } of cases) {
    const { discover_result: server, compatible: probe } = json(evidence(fixture)).crude_extension;
    probe.meta[clientKey].extensions[key].revision = "1.1.0";
    server.ttlMs = 30000;
    const age = change === "expired" ? 30000 : 1;
    const settings = server.capabilities.extensions[key];
    const catalog = probe.read_results[settings.adapters[0].read];
    const flags = catalog.data._protocol.capabilities;
    if (change === "missing") delete settings.safety;
    if (change === "partial") delete settings.safety.confirmation_tokens;
    if (change === "old-revision") settings.revision = "1.0.0";
    if (change === "wrong-profile") settings.safety.gatekeeper_profiles = ["development"];
    if (change === "contradicted") flags.confirmation = false;
    const usable = age < server.ttlMs && active(server, probe) && introspection(catalog) &&
      settings.safety?.gatekeeper_profiles.includes("production") === true &&
      flags.confirmation === true && flags.execution_safety_loop === "enforcing";
    assert.equal(usable, expect, change);
  }
}

const checks = {
  "crude-negotiate": negotiate,
  "crude-fallback": fallback,
  "crude-envelope": envelopes,
  "crude-introspect": catalog,
  "crude-handles": handles,
  "crude-safety": safety,
  "crude-supervision": supervision,
};

for (const { check, text, input } of requirements) {
  test(`${check} — ${text}`, () => checks[check](input));
}

function verifySource(source) {
  const [path, anchor] = source.split("#");
  const content = read(path);
  if (!anchor) return;
  const headings = content.match(/^#+ .+$/gm);
  const slugs = headings.map((h) => h.replace(/^#+ /, "").toLowerCase().replace(/[^a-z0-9 -]/g, "").replaceAll(" ", "-"));
  assert.ok(slugs.includes(anchor), source);
}

test("SEP requirements, scenario IDs and live document references agree", () => {
  const draft = read("proposals/draft-crude-extension.md");
  const matrix = read("tests/conformance/extensions/README.md");
  const spec = `docs/versions/${read("SPEC_VERSION").trim()}.md#103-extensions`;
  assert.ok(suite.spec_url.endsWith("/" + spec));
  assert.ok(draft.includes(suite.spec_url));
  verifySource(spec);
  for (const [, path] of draft.matchAll(/\]\(\.\.\/([^)]+)\)/g)) verifySource(path);
  assert.deepEqual(requirements.map((r) => r.check).sort(), Object.keys(checks).sort());
  const section = draft.split("## Specification\n")[1].split("\n## ")[0];
  const rules = section.split("\n").filter((line) => /\b(MUST|SHALL|SHOULD|REQUIRED|RECOMMENDED)\b/.test(line));
  assert.equal(rules.length, requirements.length);
  for (const { check, text, source } of requirements) {
    verifySource(source);
    assert.ok(rules.some((row) => row.includes(`[${check}](../${source}) | ${text} |`)), check);
    assert.ok(matrix.includes(`\`${check}\``), check);
  }
});

test("SEP client and server examples validate against the declaration schema", () => {
  const draft = read("proposals/draft-crude-extension.md");
  const examples = [...draft.matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) => JSON.parse(m[1]));
  assert.equal(examples.length, 2);
  const [capabilities, settings] = examples;
  const { compatible, discover_result: server } = json(evidence("reference-level1.json")).crude_extension;
  compatible.meta[clientKey] = capabilities;
  server.capabilities.extensions[key] = settings;
  assert.ok(clientMeta(compatible.meta), ajv.errorsText(clientMeta.errors));
  assert.ok(discovery(server), ajv.errorsText(discovery.errors));
});

test("scenario schema rejects malformed inputs and foreign evidence paths", () => {
  for (const patch of [{ fixture: "../other.json" }, { cases: [] }, { extra: true }]) {
    const invalid = structuredClone(suite);
    Object.assign(invalid.requirements.find((r) => r.check === "crude-negotiate").input, patch);
    assert.equal(manifest(invalid), false);
  }
});
