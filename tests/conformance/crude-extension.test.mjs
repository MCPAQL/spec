import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const runner = fileURLToPath(new URL("../../scripts/run-conformance-tests.mjs", import.meta.url));
const reference = readFileSync(new URL("./evidence/reference-level1.json", import.meta.url), "utf8");

function checkExtension(t, fixture, expected) {
  const dir = mkdtempSync(join(tmpdir(), "crude-extension-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "fixture.json");
  writeFileSync(path, JSON.stringify(fixture));
  const args = [runner, "test", path, "--category", "CRUDE Extension", "--format", "json"];
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { encoding: "utf8" });
  assert.equal(status, expected === "PASS" ? 0 : 1, stderr || stdout);
  const [category] = JSON.parse(stdout).categories;
  assert.equal(category.name, "CRUDE Extension");
  assert.equal(category.result, expected);
}

for (const [profile, endpoints, expected] of [
  ["widgets", ["read", "delete"], "FAIL"],
  ["widgets", ["read", "publish"], "FAIL"],
  [undefined, ["read", "publish"], "FAIL"],
  ["crude", ["read", "publish"], "FAIL"],
  ["widgets", ["create", "read", "update", "delete", "execute"], "PASS"],
]) {
  test(`${profile ?? "unnamed"} catalog with ${endpoints.join(", ")} should ${expected}`, (t) => {
    const fixture = JSON.parse(reference);
    delete fixture.exposed_endpoints;
    fixture.endpoint_profile = profile;
    fixture.introspection.operations_list.data.operations = endpoints.map((endpoint) => ({
      name: `${endpoint}_widget`,
      semantic_category: endpoint === "publish" ? "EXECUTE" : endpoint.toUpperCase(),
      endpoint,
      description: `${endpoint} a widget.`,
    }));
    checkExtension(t, fixture, expected);
  });
}

for (const [scenario, extra, expected] of [
  ["compatible", 42, "FAIL"],
  ["unaware", "  ", "FAIL"],
  ["incompatible", "", "FAIL"],
  ["incompatible", "another_tool", "PASS"],
]) {
  test(`${scenario} tools/list with extra ${JSON.stringify(extra)} should ${expected}`, (t) => {
    const fixture = JSON.parse(reference);
    fixture.crude_extension[scenario].tool_names.push(extra);
    checkExtension(t, fixture, expected);
  });
}
